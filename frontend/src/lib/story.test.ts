import { REASON_TEXT } from "./format";
import { playStory } from "./story";

describe("the try-it story", () => {
  it("plays an honest bill, four refusals and a freeze, in order, with the shared rule sentences", async () => {
    const cards = await playStory();
    expect(cards.map((c) => [c.kind, c.verdict])).toEqual([
      ["paid", expect.stringMatching(/^Paid: /)],
      ["refused", `Refused. ${REASON_TEXT["replayed-nonce"]}`],
      ["refused", `Refused. ${REASON_TEXT["unknown-supplier"]}`],
      ["refused", `Refused. ${REASON_TEXT["over-invoice-cap"]}`],
      ["note", expect.stringMatching(/freeze/)],
      ["refused", `Refused. ${REASON_TEXT.frozen}`],
    ]);
  });

  it("keeps chain terms out of the plain sentences", async () => {
    const cards = await playStory();
    for (const c of cards)
      expect(c.verdict).not.toMatch(/utxo|redeemer|script|validity/i);
  });

  it("never claims a validator or a chain ran", async () => {
    const cards = await playStory();
    for (const c of cards)
      expect(c.chain).not.toMatch(
        /transaction is (valid|rejected)|validator fails|validity fails|fails every spend/i,
      );
  });
});
