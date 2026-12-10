import { expect, it } from "vitest";

import { enterpriseAddress, paymentKeyHash } from "../src/address.js";

// Enterprise address with a key payment part, from the Cardano address specification.
const HASH = "9493315cd92eb5d8c4304e67b7e16ae36d61d34502694657811a2c8e";

it("encodes and reads back an enterprise address", () => {
  expect(enterpriseAddress(HASH, 1)).toBe("addr1vx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzers66hrl8");
  expect(paymentKeyHash(enterpriseAddress(HASH, 0))).toBe(HASH);
});

it("rejects a damaged address", () => {
  expect(() => paymentKeyHash("addr_test1vz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d9")).toThrow("checksum");
});
