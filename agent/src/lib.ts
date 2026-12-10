import type { Lib } from "./api.js";

// The specifier is not a literal so this component builds before the library does.
const LIB = "agentspend-off-chain";
const LIB_NODE = "agentspend-off-chain/node";

export async function loadLib(): Promise<Lib> {
  const [core, node] = (await Promise.all([import(LIB), import(LIB_NODE)])) as [
    Omit<Lib, "createWalletFromEnv">,
    Pick<Lib, "createWalletFromEnv">,
  ];
  return { ...core, createWalletFromEnv: node.createWalletFromEnv };
}
