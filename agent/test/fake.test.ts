import { ValidatorRefusal } from "agentspend-off-chain";
import { expect, it } from "vitest";

import { DEMO_TERMS } from "../src/attacks.js";
import { FakeAccount, fakeSigning } from "./fake.js";

const key = fakeSigning.newSupplierKey();
const above = DEMO_TERMS.supplier.cosignAbove + 1n;
const signed = (nonce: bigint) =>
  fakeSigning.signInvoice(
    { account: "aa01", supplier: key.publicKey, nonce, payee: "addr_test1x", policy: "", asset: "", reference: "", amount: above, due: Date.now() + 60_000 },
    key.secretKey,
  );

it("gives the library's cosign refusal only when it is the sole reason", async () => {
  const account = new FakeAccount("aa01", [key.publicKey]);
  await expect(account.pay([signed(1n)])).rejects.toThrow(/needs the owner wallet/);
});

it("gives the validator refusal when another rule also fails", async () => {
  const account = new FakeAccount("aa01", [key.publicKey]);
  await expect(account.pay([signed(0n)])).rejects.toBeInstanceOf(ValidatorRefusal);
});
