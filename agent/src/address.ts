// Minimal bech32 for Cardano addresses: enough to mint throwaway payees and to read a
// wallet's payment key hash without pulling in a wallet library.
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values: number[]): number {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    GEN.forEach((g, i) => {
      if ((top >>> i) & 1) chk ^= g;
    });
  }
  return chk >>> 0;
}

const expand = (hrp: string): number[] => [
  ...Array.from(hrp, (c) => c.charCodeAt(0) >>> 5),
  0,
  ...Array.from(hrp, (c) => c.charCodeAt(0) & 31),
];

function convert(data: number[], from: number, to: number, pad: boolean): number[] {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const v of data) {
    acc = (acc << from) | v;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((acc >>> bits) & ((1 << to) - 1));
    }
    acc &= (1 << bits) - 1;
  }
  if (pad && bits > 0) out.push((acc << (to - bits)) & ((1 << to) - 1));
  else if (!pad && (bits >= from || (acc << (to - bits)) & ((1 << to) - 1))) throw new Error("bad padding");
  return out;
}

function bech32Encode(hrp: string, bytes: Uint8Array): string {
  const data = convert([...bytes], 8, 5, true);
  const mod = polymod([...expand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ 1;
  const check = [0, 1, 2, 3, 4, 5].map((i) => (mod >>> (5 * (5 - i))) & 31);
  return `${hrp}1${[...data, ...check].map((d) => CHARSET[d]).join("")}`;
}

function bech32Decode(text: string): { hrp: string; bytes: Uint8Array } {
  const at = text.lastIndexOf("1");
  if (at < 1 || text !== text.toLowerCase()) throw new Error("not a bech32 string");
  const hrp = text.slice(0, at);
  const data = Array.from(text.slice(at + 1), (c) => CHARSET.indexOf(c));
  if (data.some((d) => d < 0) || data.length < 6) throw new Error("not a bech32 string");
  if (polymod([...expand(hrp), ...data]) !== 1) throw new Error("bad bech32 checksum");
  return { hrp, bytes: Uint8Array.from(convert(data.slice(0, -6), 5, 8, false)) };
}

const toHex = (b: Uint8Array): string => Buffer.from(b).toString("hex");

/** Payment key hash (hex) of a Shelley address whose payment credential is a key. */
export function paymentKeyHash(address: string): string {
  const { bytes } = bech32Decode(address);
  const type = (bytes[0] ?? 0xff) >>> 4;
  if (![0, 2, 4, 6].includes(type) || bytes.length < 29) throw new Error("address has no payment key hash");
  return toHex(bytes.slice(1, 29));
}

/** An enterprise address for a key hash, so a demo can name a payee nobody holds. */
export function enterpriseAddress(keyHashHex: string, networkId: 0 | 1): string {
  const bytes = new Uint8Array(29);
  bytes[0] = 0x60 | networkId;
  bytes.set(Buffer.from(keyHashHex, "hex"), 1);
  return bech32Encode(networkId === 1 ? "addr" : "addr_test", bytes);
}
