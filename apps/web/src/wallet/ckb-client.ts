// The page's CKB client: testnet, through the same-origin /ckb proxy. Wiring only, so no test.
import { ccc } from "@ckb-ccc/core";

const CKB_RPC_PATH = "/ckb";

export function openPageCkbClient(origin: string): ccc.Owner<ccc.Client> {
  return ccc.ClientPublicTestnet.open({ urls: [`${origin}${CKB_RPC_PATH}`] });
}
