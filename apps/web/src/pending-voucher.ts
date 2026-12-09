export type PendingVoucher = {
  readonly set: (code: string) => void;
  /** Returns the code once, then forgets it. */
  readonly take: () => string | undefined;
};

// Memory only, never storage: a reload or a closed tab drops the code, and the link still holds it.
export function createPendingVoucher(): PendingVoucher {
  let code: string | undefined;
  return {
    set: (next) => {
      code = next;
    },
    take: () => {
      const taken = code;
      code = undefined;
      return taken;
    },
  };
}

/** The hand-off from a gift link to the redemption screen. */
export const pendingVoucher: PendingVoucher = createPendingVoucher();
