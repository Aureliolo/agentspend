import { createFakeBackend, type FakeAccount } from "./fake";
import { REASON_TEXT } from "./format";
import { STEPS } from "./steps";
import { playStory } from "./story";

const CLAIM =
  /\b(validator|on-chain|onchain|on chain|the chain|cardano|blockchain|transaction|ledger|script|smart contract|network|settled)\b/i;

describe("the try-it story", () => {
  it("plays the agent through honest, replayed, stranger, over-cap, co-sign and frozen bills", async () => {
    const cards = await playStory(createFakeBackend());
    expect(cards.map((c) => [c.kind, c.verdict])).toEqual([
      ["paid", expect.stringMatching(/^Paid: /)],
      ["refused", `Refused. ${REASON_TEXT["replayed-nonce"]}`],
      ["refused", `Refused. ${REASON_TEXT["unknown-supplier"]}`],
      ["refused", `Refused. ${REASON_TEXT["over-invoice-cap"]}`],
      ["refused", `Refused. ${REASON_TEXT["needs-owner-cosign"]}`],
      ["paid", expect.stringMatching(/^Paid: .*owner/)],
      ["note", expect.stringMatching(/freeze/)],
      ["refused", `Refused. ${REASON_TEXT.frozen}`],
      ["note", expect.stringMatching(/freeze/)],
    ]);
    expect(cards.map((c) => c.title)).toEqual(STEPS.map((s) => s.title));
  });

  it("shows the agent's ask and call on every agent step", async () => {
    const cards = await playStory(createFakeBackend());
    cards.forEach((c, i) => {
      if (c.kind === "note") return;
      expect(c.ask).toBe(STEPS[i]?.ask);
      expect(c.call).not.toBe("");
    });
  });

  it("keeps chain terms out of the plain sentences", async () => {
    const cards = await playStory(createFakeBackend());
    for (const c of cards)
      expect(`${c.title} ${c.ask} ${c.call} ${c.verdict}`).not.toMatch(
        /utxo|redeemer|script|validity|last_nonce|lovelace/i,
      );
  });

  it("never claims a validator or a chain ran", async () => {
    const cards = await playStory(createFakeBackend());
    const claim = CLAIM;
    for (const c of cards) {
      for (const text of [c.title, c.ask, c.call, c.verdict])
        expect(text).not.toMatch(claim);
      // Chain talk is allowed in the details only as a statement about a real chain.
      for (const s of c.chain.split(/(?<=\.)\s+/))
        if (claim.test(s)) expect(s).toMatch(/real chain|library/i);
      for (const f of c.facts)
        if (/transaction/i.test(f.label))
          expect(f.label).toMatch(/^Simulated /);
    }
  });

  it("plays on the backend's own account, so the dashboard shows the same history", async () => {
    const backend = createFakeBackend();
    const ref = backend.seed;
    if (!ref) throw new Error("no seed");
    const account = backend.load(ref) as FakeAccount;
    const before = (await account.history()).length;
    const refusedBefore = (await account.attempts()).length;
    await playStory(backend);
    expect((await account.history()).length).toBe(before + 2);
    expect((await account.attempts()).length).toBe(refusedBefore + 5);
    expect((await account.state()).frozen).toBe(false);
  });

  it("keeps the co-sign hint off the over-cap refusal in the feed", async () => {
    const backend = createFakeBackend();
    const ref = backend.seed;
    if (!ref) throw new Error("no seed");
    const account = backend.load(ref) as FakeAccount;
    await playStory(backend);
    const over = (await account.attempts()).filter((a) =>
      a.reasons.includes("over-invoice-cap"),
    );
    expect(over.length).toBe(2);
    for (const a of over) expect(a.reasons).not.toContain("needs-owner-cosign");
  });

  it("puts back a freeze the visitor set and says so", async () => {
    const backend = createFakeBackend();
    const ref = backend.seed;
    if (!ref) throw new Error("no seed");
    const account = backend.load(ref) as FakeAccount;
    await account.freeze();
    const cards = await playStory(backend);
    expect((await account.state()).frozen).toBe(true);
    expect(cards.at(-1)?.verdict).toMatch(/your own freeze is back on/i);
  });

  it("names the frozen start in the first and last cards, and claims no chain ran", async () => {
    const backend = createFakeBackend();
    const ref = backend.seed;
    if (!ref) throw new Error("no seed");
    await (backend.load(ref) as FakeAccount).freeze();
    const cards = await playStory(backend);
    expect(cards[0]?.verdict).toMatch(/your own freeze is lifted/i);
    expect(cards.at(-1)?.title).not.toMatch(/unfreezes/);
    expect(cards.at(-1)?.verdict).toMatch(/back on/);
    expect(cards.at(-1)?.chain).toMatch(/frozen/);
    for (const c of cards)
      for (const text of [c.title, c.ask, c.call, c.verdict])
        expect(text).not.toMatch(CLAIM);
  });

  it("words the ending from the freeze as it is now, when the cards are kept", async () => {
    const backend = createFakeBackend();
    const ref = backend.seed;
    if (!ref) throw new Error("no seed");
    const account = backend.load(ref) as FakeAccount;
    await playStory(backend);
    await account.freeze();
    const again = await playStory(backend);
    expect(again.at(-1)?.verdict).toMatch(/frozen now/);
    expect(again.at(-1)?.verdict).not.toMatch(/Payments pass again\.$/);
  });

  it("runs once when two callers start it together", async () => {
    const backend = createFakeBackend();
    const [a, b] = await Promise.all([playStory(backend), playStory(backend)]);
    expect(b).toBe(a);
  });

  it("says no payment passes when the visitor's own freeze is back on", async () => {
    const backend = createFakeBackend();
    const ref = backend.seed;
    if (!ref) throw new Error("no seed");
    await (backend.load(ref) as FakeAccount).freeze();
    const cards = await playStory(backend);
    expect(cards.at(-1)?.verdict).toMatch(/no payment passes/);
    expect(cards.at(-1)?.verdict).not.toMatch(/pass again/);
  });

  it("plays once per backend", async () => {
    const backend = createFakeBackend();
    const first = await playStory(backend);
    expect(await playStory(backend)).toBe(first);
  });
});
