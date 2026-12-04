const MS_PER_SECOND = 1000;

/** Fiber's network tag: `Fibb` mainnet, `Fibt` testnet, `Fibd` devnet. */
export type FiberCurrency = "Fibb" | "Fibt" | "Fibd";

/** The node's `parse_invoice` result, converted by the caller to bigint and units. */
export type DecodedInvoice = {
  readonly currency: FiberCurrency;
  /** `undefined` for an invoice that lets the payer choose the amount. */
  readonly amountShannons: bigint | undefined;
  readonly payeePublicKey: string | undefined;
  /** Present when the invoice is paid in a token, so its amount is not in shannons. */
  readonly udtScript: string | undefined;
  readonly createdAtMs: number;
  readonly expirySec: number | undefined;
};

// The invoice must ask exactly this amount: the reseller's fee is a routing fee paid on top.
export type InvoiceQuote = {
  readonly amountShannons: bigint;
  readonly payeePublicKey: string;
  readonly currency: FiberCurrency;
};

// Ordered as the checks run: the first failure is the one reported.
export const INVOICE_REFUSAL_CODES = [
  "INVOICE_CURRENCY_MISMATCH",
  "INVOICE_AMOUNT_MISMATCH",
  "INVOICE_PAYEE_MISMATCH",
  "INVOICE_EXPIRED",
] as const;
export type InvoiceRefusalCode = (typeof INVOICE_REFUSAL_CODES)[number];

export type InvoiceCheck =
  { readonly ok: DecodedInvoice } | { readonly refuse: InvoiceRefusalCode };

export function checkInvoice(input: {
  readonly invoice: DecodedInvoice;
  readonly quote: InvoiceQuote;
  readonly nowMs: number;
}): InvoiceCheck {
  const { invoice, quote, nowMs } = input;
  assertValidArguments(quote, nowMs);

  if (invoice.currency !== quote.currency || invoice.udtScript !== undefined) {
    return { refuse: "INVOICE_CURRENCY_MISMATCH" };
  }
  if (invoice.amountShannons !== quote.amountShannons) {
    return { refuse: "INVOICE_AMOUNT_MISMATCH" };
  }
  if (
    invoice.payeePublicKey === undefined ||
    normalizePublicKey(invoice.payeePublicKey) !== normalizePublicKey(quote.payeePublicKey)
  ) {
    return { refuse: "INVOICE_PAYEE_MISMATCH" };
  }
  const expiresAtMs = expiryInstantMs(invoice);
  if (expiresAtMs === undefined || nowMs >= expiresAtMs) {
    return { refuse: "INVOICE_EXPIRED" };
  }
  return { ok: invoice };
}

// Fiber writes a public key as hex without `0x` but accepts it with one.
function normalizePublicKey(publicKey: string): string {
  return publicKey.replace(/^0x/i, "").toLowerCase();
}

// Undefined when the invoice cannot be shown to be still payable: Fiber's default expiry is not
// documented, and a time outside safe integers cannot be compared exactly.
function expiryInstantMs(invoice: DecodedInvoice): number | undefined {
  const { createdAtMs, expirySec } = invoice;
  if (
    expirySec === undefined ||
    !isNonNegativeInteger(expirySec) ||
    !isNonNegativeInteger(createdAtMs)
  ) {
    return undefined;
  }
  const expiresAtMs = createdAtMs + expirySec * MS_PER_SECOND;
  return Number.isSafeInteger(expiresAtMs) ? expiresAtMs : undefined;
}

function assertValidArguments(quote: InvoiceQuote, nowMs: number): void {
  if (quote.amountShannons <= 0n) {
    throw new RangeError("The quoted amount must be positive.");
  }
  if (!isNonNegativeInteger(nowMs)) {
    throw new RangeError("nowMs must be a non-negative integer of milliseconds.");
  }
}

function isNonNegativeInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}
