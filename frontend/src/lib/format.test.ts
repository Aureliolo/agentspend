import {
  formatAda,
  formatTime,
  invoiceUnit,
  parseAda,
  withoutCosignHint,
} from "./format";

describe("the co-sign hint", () => {
  it("stays when only the owner's signature is missing", () => {
    expect(withoutCosignHint(["needs-owner-cosign"], false)).toEqual([
      "needs-owner-cosign",
    ]);
  });

  it("goes when the owner signs, keeping the other reasons", () => {
    expect(withoutCosignHint(["needs-owner-cosign", "frozen"], true)).toEqual([
      "frozen",
    ]);
  });

  it("goes over the per-invoice cap, which a signature cannot lift", () => {
    expect(
      withoutCosignHint(["over-invoice-cap", "needs-owner-cosign"], false),
    ).toEqual(["over-invoice-cap"]);
  });
});

describe("ADA amounts", () => {
  it("reads whole and decimal ADA as lovelace", () => {
    expect(parseAda("12")).toBe(12_000_000n);
    expect(parseAda(" 1.5 ")).toBe(1_500_000n);
    expect(parseAda("0.000001")).toBe(1n);
  });

  it.each(["", "-1", "1.", "1.1234567", "abc", "1,5"])("rejects %j", (text) => {
    expect(parseAda(text)).toBeUndefined();
  });

  it("prints without trailing zeros", () => {
    expect(formatAda(1_234_500_000n)).toBe("1,234.5");
    expect(formatAda(2_000_000n)).toBe("2");
    expect(formatAda(1n)).toBe("0.000001");
  });
});

it("names ADA invoices lovelace and token invoices policy plus name", () => {
  expect(invoiceUnit({ policy: "", asset: "" })).toBe("lovelace");
  expect(invoiceUnit({ policy: "aa", asset: "bb" })).toBe("aabb");
});

describe("figures read at a glance", () => {
  it("rounds to the places asked for and keeps the exact form by default", () => {
    expect(formatAda(9_999_994_000n, 2)).toBe("9,999.99");
    expect(formatAda(1_999_999n, 2)).toBe("2");
    expect(formatAda(9_999_994_000n)).toBe("9,999.994");
  });

  it("writes every time in UTC with its zone", () => {
    expect(formatTime(Date.UTC(2026, 11, 12, 9, 5))).toBe(
      "2026-12-12 09:05 UTC",
    );
  });
});
