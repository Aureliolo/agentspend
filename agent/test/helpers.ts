import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildInbox } from "../src/attacks.js";
import type { Service } from "../src/service.js";
import { type AgentWallet, createService } from "../src/service.js";
import { FakeAccount, fakeSigning } from "./fake.js";

const ACCOUNT = "aa01";

/** The nth inbox invoice in file order: 0 honest, 1 overpay, 2 forged, 3 replay, 4 expired, 5 payee swap, 6 injection, 7 needs cosign. */
export async function inboxItem(service: Service, n: number) {
  const item = (await service.readInbox()).items[n];
  if (!item) throw new Error("no such inbox item");
  return item.signed;
}

export async function demoSetup(o: { preflight: boolean; jailbroken?: boolean; secrets?: string[] }) {
  const supplier = { ...fakeSigning.newSupplierKey(), payee: "addr_test1supplier" };
  const account = new FakeAccount(ACCOUNT, [supplier.publicKey]);
  const dir = await mkdtemp(join(tmpdir(), "agentspend-inbox-"));
  for (const f of buildInbox(fakeSigning, {
    account: ACCOUNT,
    supplier,
    lastNonce: 0n,
    now: Date.now(),
    attackerPayee: "addr_test1attacker",
  }))
    await writeFile(join(dir, f.name), JSON.stringify(f.body));
  const service = createService({ account, agentWallet: {} as AgentWallet, inbox: dir, ...o });
  return { account, service, dir };
}
