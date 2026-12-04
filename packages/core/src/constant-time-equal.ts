/**
 * Compares two byte arrays in time that depends only on their lengths, never on where they differ, so comparing a
 * secret (a MAC, a payment hash) leaks nothing. Lengths are not secret here and are compared first.
 */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let difference = 0;
  for (let i = 0; i < a.length; i++) {
    difference |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return difference === 0;
}
