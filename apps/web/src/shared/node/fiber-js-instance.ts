// The only importer of fiber-js: new Fiber() starts Workers and needs Document-Isolation-Policy.
import { Fiber } from "@nervosnetwork/fiber-js";
import type { FiberJsInstance } from "@payasyouask/fiber";

export type BrowserFiber = FiberJsInstance & {
  readonly getDefaultConfig: (network: "mainnet" | "testnet", ckbRpcUrl: string) => string;
};

export function createFiberJsInstance(): BrowserFiber {
  return new Fiber();
}
