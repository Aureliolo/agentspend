import { playStory } from "./story";

describe("the try-it story", () => {
  it("plays an honest bill, four refusals and a freeze, in order", async () => {
    const cards = await playStory();
    expect(cards.map((c) => [c.kind, c.verdict])).toEqual([
      ["paid", expect.stringMatching(/^Paid: /)],
      ["refused", "Refused: this bill was already paid."],
      ["refused", "Refused: this supplier is not on your list."],
      [
        "refused",
        "Refused: this bill is bigger than the most you allow for this supplier.",
      ],
      ["note", expect.stringMatching(/freeze/)],
      ["refused", "Refused: you froze the account, so nothing can be paid."],
    ]);
  });

  it("keeps chain terms out of the plain sentences", async () => {
    const cards = await playStory();
    for (const c of cards)
      expect(c.verdict).not.toMatch(/utxo|redeemer|script|validity/i);
  });
});
