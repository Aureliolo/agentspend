import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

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

/** Reads signed invoices from a folder of .json files or an http(s) URL. */
export async function loadInbox(source: string): Promise<Inbox> {
  const out: Inbox = { source, items: [], problems: [] };
  if (/^https?:\/\//i.test(source)) {
    const res = await fetch(source, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`inbox URL answered ${String(res.status)}`);
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new Error("inbox answer is too large");
    parseEntries("url", JSON.parse(text), out);
    return out;
  }
  const files = (await readdir(source)).filter((f) => f.endsWith(".json")).sort();
  for (const file of files) {
    try {
      parseEntries(file, JSON.parse(await readFile(join(source, file), "utf8")), out);
    } catch (e) {
      out.problems.push(`${file}: ${e instanceof Error ? e.message : "unreadable"}`);
    }
  }
  return out;
}
