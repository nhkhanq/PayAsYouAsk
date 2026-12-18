import {
  CREDIT_KEY_BYTES,
  creditAccountId,
  formatCreditKey,
  parseCreditKey,
} from "@payasyouask/core";

export const CREDIT_KEY_STORAGE_NAME = "payasyouask-credit-key";

export type StoredCreditKey = { readonly creditKey: string; readonly accountId: string };

export type CreditKeyReadCode = "CREDIT_KEY_UNREADABLE" | "CREDIT_KEY_STORE_UNAVAILABLE";
export type CreditKeyRestoreCode = CreditKeyReadCode | "CREDIT_KEY_EXISTS" | "CREDIT_KEY_INVALID";

export type CreditKeyStore = {
  readonly read: () =>
    { readonly ok: StoredCreditKey | undefined } | { readonly refuse: CreditKeyReadCode };
  readonly readOrCreate: () =>
    { readonly ok: StoredCreditKey } | { readonly refuse: CreditKeyReadCode };
  readonly restore: (
    text: string,
  ) => { readonly ok: StoredCreditKey } | { readonly refuse: CreditKeyRestoreCode };
};

const UNAVAILABLE = { refuse: "CREDIT_KEY_STORE_UNAVAILABLE" } as const;

function toStored(creditKey: string): StoredCreditKey | undefined {
  const parsed = parseCreditKey(creditKey);
  return "ok" in parsed ? { creditKey, accountId: creditAccountId(parsed.ok) } : undefined;
}

// A stored value is never replaced, even an unreadable one: replacing it would orphan its credit.
export function createCreditKeyStore(
  storage: () => Storage,
  randomBytes: (length: number) => Uint8Array,
): CreditKeyStore {
  function read(): { ok: StoredCreditKey | undefined } | { refuse: CreditKeyReadCode } {
    let text: string | null;
    try {
      text = storage().getItem(CREDIT_KEY_STORAGE_NAME);
    } catch {
      return UNAVAILABLE;
    }
    if (text === null) return { ok: undefined };
    const stored = toStored(text);
    return stored === undefined ? { refuse: "CREDIT_KEY_UNREADABLE" } : { ok: stored };
  }

  function save(creditKey: string): { ok: StoredCreditKey } | { refuse: CreditKeyRestoreCode } {
    const stored = toStored(creditKey);
    if (stored === undefined) return { refuse: "CREDIT_KEY_INVALID" };
    try {
      storage().setItem(CREDIT_KEY_STORAGE_NAME, creditKey);
    } catch {
      return UNAVAILABLE;
    }
    return { ok: stored };
  }

  return {
    read,
    readOrCreate: () => {
      const current = read();
      if ("refuse" in current) return current;
      if (current.ok !== undefined) return { ok: current.ok };
      const saved = save(formatCreditKey(randomBytes(CREDIT_KEY_BYTES)));
      return "ok" in saved ? saved : UNAVAILABLE;
    },
    restore: (text) => {
      const current = read();
      if ("refuse" in current) return current;
      if (current.ok !== undefined) return { refuse: "CREDIT_KEY_EXISTS" };
      return save(text.trim());
    },
  };
}

let pageCreditKeyStore: CreditKeyStore | undefined;

export function getPageCreditKeyStore(): CreditKeyStore {
  pageCreditKeyStore ??= createCreditKeyStore(
    () => window.localStorage,
    (length) => crypto.getRandomValues(new Uint8Array(length)),
  );
  return pageCreditKeyStore;
}
