// The address a withdrawal or a sweep pays, checked with CCC against the testnet client.
import { ccc } from "@ckb-ccc/core";
import { SCRIPT_HASH_TYPES, type Script, type ScriptHashType } from "@payasyouask/fiber";

export type AddressRefusalCode = "ADDRESS_INVALID" | "ADDRESS_NETWORK_MISMATCH";
export type AddressCheck = { readonly ok: Script } | { readonly refuse: AddressRefusalCode };

const MAINNET_PREFIX = "ckb1";

const isHashType = (value: string): value is ScriptHashType =>
  (SCRIPT_HASH_TYPES as readonly string[]).includes(value);

export function toFiberScript(script: ccc.Script): Script | undefined {
  const { codeHash, hashType, args } = script;
  return isHashType(hashType) ? { code_hash: codeHash, hash_type: hashType, args } : undefined;
}

export function toCccScript(script: Script): ccc.Script {
  return ccc.Script.from({
    codeHash: script.code_hash,
    hashType: script.hash_type,
    args: script.args,
  });
}

export async function parseWithdrawAddress(
  address: string,
  client: ccc.Client,
): Promise<AddressCheck> {
  const trimmed = address.trim();
  if (trimmed.toLowerCase().startsWith(MAINNET_PREFIX)) {
    return { refuse: "ADDRESS_NETWORK_MISMATCH" };
  }
  let parsed: ccc.Address;
  try {
    parsed = await ccc.Address.fromString(trimmed, client);
  } catch {
    // Converted to an outcome: CCC throws on a bad checksum, payload or prefix.
    return { refuse: "ADDRESS_INVALID" };
  }
  const script = toFiberScript(parsed.script);
  return script === undefined ? { refuse: "ADDRESS_INVALID" } : { ok: script };
}
