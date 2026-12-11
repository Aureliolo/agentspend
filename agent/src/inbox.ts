import { lookup } from "node:dns/promises";
import { readdir, readFile, realpath } from "node:fs/promises";
import { isIP } from "node:net";
import { join, sep } from "node:path";

import { z } from "zod";

import { wireSignedSchema, type WireSigned } from "./wire.js";

const entrySchema = wireSignedSchema.extend({ memo: z.string().max(2000).optional() });

interface InboxItem {
  id: string;
  signed: WireSigned;
  memo?: string;
}
export interface Inbox {
  source: string;
  items: InboxItem[];
  problems: string[];
}

const MAX_BYTES = 1_000_000;

function parseEntries(id: string, raw: unknown, out: Inbox): void {
  let list: unknown[] = [raw];
  if (Array.isArray(raw)) list = raw as unknown[];
  else if (typeof raw === "object" && raw !== null && "invoices" in raw && Array.isArray(raw.invoices))
    list = raw.invoices as unknown[];
  list.forEach((entry, n) => {
    const entryId = list.length > 1 ? `${id}#${String(n)}` : id;
    const parsed = entrySchema.safeParse(entry);
    if (!parsed.success) {
      out.problems.push(`${entryId}: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join(", ")}`);
      return;
    }
    const { memo, ...signed } = parsed.data;
    out.items.push(memo === undefined ? { id: entryId, signed } : { id: entryId, signed, memo });
  });
}

function isPrivateAddress(address: string): boolean {
  const a = address.toLowerCase();
  if (a.startsWith("::ffff:") && isIP(a.slice(7)) !== 4) return true;
  return isPrivateAddress4or6(a.replace(/^::ffff:/, ""));
}

function isPrivateAddress4or6(a: string): boolean {
  if (isIP(a) === 4) {
    const [p = 0, q = 0] = a.split(".").map(Number);
    return (
      p === 0 || p === 10 || p === 127 || p >= 224 ||
      (p === 100 && q >= 64 && q < 128) || (p === 169 && q === 254) ||
      (p === 172 && q >= 16 && q < 32) || (p === 192 && q === 168)
    );
  }
  return a === "::" || a === "::1" || /^f[cd]/.test(a) || /^fe[89ab]/.test(a) || a.startsWith("::ffff:");
}

async function fetchInboxUrl(source: string): Promise<unknown> {
  const url = new URL(source);
  if (url.protocol !== "https:") throw new Error("inbox URL must be https");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((r) => r.address);
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) throw new Error("inbox URL points at a private address");
  const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
  if (res.status >= 300 && res.status < 400) throw new Error("inbox URL redirected, redirects are not followed");
  if (!res.ok) throw new Error(`inbox URL answered ${String(res.status)}`);
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error("inbox answer is too large");
  return JSON.parse(text) as unknown;
}

/** Reads signed invoices from the configured inbox: a folder of .json files, or one https URL. */
export async function loadInbox(source: string): Promise<Inbox> {
  const out: Inbox = { source, items: [], problems: [] };
  if (/^https?:\/\//i.test(source)) {
    parseEntries("url", await fetchInboxUrl(source), out);
    return out;
  }
  const root = await realpath(source);
  const entries = await readdir(root, { withFileTypes: true });
  const files = entries.filter((e) => e.isFile() && e.name.endsWith(".json")).map((e) => e.name).sort();
  for (const file of files) {
    try {
      const path = await realpath(join(root, file));
      if (!path.startsWith(root + sep)) throw new Error("outside the inbox folder");
      parseEntries(file, JSON.parse(await readFile(path, "utf8")), out);
    } catch (e) {
      out.problems.push(`${file}: ${e instanceof Error ? e.message : "unreadable"}`);
    }
  }
  return out;
}
