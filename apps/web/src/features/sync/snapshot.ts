// What a device syncs: each item with its id and the time it last changed, and the items deleted.
// Merging keeps the newer copy of each item; a deletion newer than an item removes it everywhere.

export const SYNC_KINDS = ["chats", "workspaces", "documents", "projects"] as const;
export type SyncKind = (typeof SYNC_KINDS)[number];

export type SyncItem = { readonly id: string; readonly at: number; readonly data: unknown };
export type SyncItems = Readonly<Record<SyncKind, readonly SyncItem[]>>;

export type Snapshot = {
  readonly v: 1;
  readonly items: SyncItems;
  /** `kind:id` to when it was deleted. */
  readonly deleted: Readonly<Record<string, number>>;
};

export type SyncedIds = Readonly<Record<SyncKind, readonly string[]>>;

export type LocalChanges = Readonly<
  Record<SyncKind, { readonly put: readonly SyncItem[]; readonly remove: readonly string[] }>
>;

/** A deletion is remembered this long, so a device offline for weeks does not bring an item back. */
export const TOMBSTONE_KEEP_MS = 60 * 24 * 3_600_000;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const emptyItems = (): SyncItems => ({
  chats: [],
  workspaces: [],
  documents: [],
  projects: [],
});

export const EMPTY_SNAPSHOT: Snapshot = { v: 1, items: emptyItems(), deleted: {} };

function readItem(value: unknown): SyncItem | undefined {
  if (!isRecord(value)) return undefined;
  const { id, at, data } = value;
  if (typeof id !== "string" || id === "" || typeof at !== "number" || !Number.isFinite(at)) {
    return undefined;
  }
  return { id, at, data };
}

/** A snapshot read back from its JSON; anything damaged is dropped rather than trusted. */
export function readSnapshot(value: unknown): Snapshot | undefined {
  if (!isRecord(value) || value.v !== 1 || !isRecord(value.items)) return undefined;
  const rawItems = value.items;
  const items = Object.fromEntries(
    SYNC_KINDS.map((kind) => {
      const listed = rawItems[kind];
      return [
        kind,
        Array.isArray(listed)
          ? (listed as readonly unknown[]).flatMap((item) => readItem(item) ?? [])
          : [],
      ];
    }),
  ) as Record<SyncKind, SyncItem[]>;
  const deleted: Record<string, number> = {};
  if (isRecord(value.deleted)) {
    for (const [key, atMs] of Object.entries(value.deleted)) {
      if (typeof atMs === "number" && Number.isFinite(atMs)) deleted[key] = atMs;
    }
  }
  return { v: 1, items, deleted };
}

const byId = (items: readonly SyncItem[]): Map<string, SyncItem> =>
  new Map(items.map((item) => [item.id, item]));

/**
 * The snapshot both sides agree on, and what this device must change to match it. An item this
 * device synced before and no longer has was deleted here, now.
 */
export function mergeSnapshots(input: {
  readonly local: SyncItems;
  readonly remote: Snapshot;
  readonly synced: SyncedIds | undefined;
  readonly nowMs: number;
}): { readonly merged: Snapshot; readonly changes: LocalChanges } {
  const { local, remote, synced, nowMs } = input;
  const deleted: Record<string, number> = {};
  for (const [key, atMs] of Object.entries(remote.deleted)) {
    if (nowMs - atMs < TOMBSTONE_KEEP_MS) deleted[key] = atMs;
  }
  const items = {} as Record<SyncKind, SyncItem[]>;
  const changes = {} as Record<SyncKind, { put: SyncItem[]; remove: string[] }>;
  for (const kind of SYNC_KINDS) {
    const mine = byId(local[kind]);
    const theirs = byId(remote.items[kind]);
    for (const id of synced?.[kind] ?? []) {
      const key = `${kind}:${id}`;
      if (!mine.has(id) && theirs.has(id)) deleted[key] = Math.max(deleted[key] ?? 0, nowMs);
    }
    const kept: SyncItem[] = [];
    for (const id of new Set([...mine.keys(), ...theirs.keys()])) {
      const a = mine.get(id);
      const b = theirs.get(id);
      const newer = a === undefined ? b : b === undefined || a.at >= b.at ? a : b;
      if (newer === undefined) continue;
      const deletedAt = deleted[`${kind}:${id}`];
      if (deletedAt !== undefined && deletedAt >= newer.at) continue;
      kept.push(newer);
    }
    kept.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    items[kind] = kept;
    const keptIds = new Set(kept.map((item) => item.id));
    changes[kind] = {
      put: kept.filter((item) => {
        const current = mine.get(item.id);
        return current === undefined || current.at < item.at;
      }),
      remove: [...mine.keys()].filter((id) => !keptIds.has(id)),
    };
  }
  return { merged: { v: 1, items, deleted }, changes };
}

export const syncedIdsOf = (snapshot: Snapshot): SyncedIds => {
  const ids = (kind: SyncKind): readonly string[] => snapshot.items[kind].map((item) => item.id);
  return {
    chats: ids("chats"),
    workspaces: ids("workspaces"),
    documents: ids("documents"),
    projects: ids("projects"),
  };
};

/**
 * The snapshot cut to fit: the oldest apps go first, then documents, then chats, since an app can
 * be thousands of times larger than a chat. Workspaces are always kept.
 */
export function fitSnapshot(
  snapshot: Snapshot,
  sizeOf: (snapshot: Snapshot) => number,
  maxBytes: number,
): { readonly snapshot: Snapshot; readonly isCut: boolean } {
  let current = snapshot;
  let isCut = false;
  for (const kind of ["projects", "documents", "chats"] as const) {
    while (sizeOf(current) > maxBytes && current.items[kind].length > 0) {
      const oldest = [...current.items[kind]].sort((a, b) => a.at - b.at)[0];
      current = {
        ...current,
        items: {
          ...current.items,
          [kind]: current.items[kind].filter((item) => item !== oldest),
        },
      };
      isCut = true;
    }
  }
  return { snapshot: current, isCut };
}
