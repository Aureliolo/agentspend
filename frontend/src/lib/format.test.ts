import { formatAda, invoiceUnit, parseAda } from "./format";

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
