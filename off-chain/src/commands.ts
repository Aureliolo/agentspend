/** Every command once: its name, how many words it needs after the account name, and its help lines. */
export const COMMANDS: readonly { name: string; words: number; help: readonly string[] }[] = [
  {
    name: "status",
    words: 0,
    help: [
      "  status                     whether the blueprint and environment are ready. No key needed.",
    ],
  },
  {
    name: "supplier-key",
    words: 0,
    help: [
      "  supplier-key               make a supplier key pair. No key needed.",
    ],
  },
  {
    name: "state",
    words: 0,
    help: [
      "  state <name> [--json]      the account's balance, limits and suppliers. No key needed.",
    ],
  },
  {
    name: "history",
    words: 0,
    help: [
      "  history <name> [--json]    the payments made. No key needed.",
    ],
  },
  {
    name: "open",
    words: 1,
    help: [
      "  open <name> <supplierKey>:<maxPerInvoice>:<cosignAbove>:<maxPerPeriod>[:<unit>]... [--fund <lovelace>] [--per-output <lovelace>] [--period-ms <ms>] [--period-max <lovelace>] [--fee-cap <lovelace>] [--allow <unit>]...",
      "                             create an account. Needs the owner key (MNEMONIC) and the agent key (AGENT_MNEMONIC).",
    ],
  },
  {
    name: "deploy",
    words: 0,
    help: [
      "  deploy <name>              redeploy reference scripts that are gone. Needs the owner key.",
    ],
  },
  {
    name: "fund",
    words: 1,
    help: [
      "  fund <name> <quantity> [unit]",
      "                             add funds to the account. Needs the owner key.",
    ],
  },
  {
    name: "fund-agent",
    words: 0,
    help: [
      "  fund-agent <lovelace>      send ADA from the owner wallet to the agent wallet, which pays fees and collateral. Needs the owner key and the agent key.",
    ],
  },
  {
    name: "invoice",
    words: 3,
    help: [
      "  invoice <accountId> <payee> <amount> <nonce> [--key-file <file>] [--unit <unit>] [--due <ms>] [--reference <text>]",
      "                             sign an invoice for the account id (the wallet policy id followed by the asset name, which the account owner shares and sees in state or the dashboard). Needs only the supplier secret key (--key-file or SUPPLIER_SECRET_KEY): no owner key and no chain connection.",
    ],
  },
  {
    name: "pay",
    words: 1,
    help: [
      "  pay <name> <invoiceFile>...",
      "                             pay signed invoices. Needs the agent key, and the owner key for amounts above the co-sign limit.",
    ],
  },
  {
    name: "attempt",
    words: 1,
    help: [
      "  attempt <name> <invoiceFile>...",
      "                             try to pay signed invoices that should be refused, to show the validators reject them. Needs the agent key.",
    ],
  },
  {
    name: "freeze",
    words: 0,
    help: [
      "  freeze <name>              stop all payments. Needs the owner key.",
    ],
  },
  {
    name: "unfreeze",
    words: 0,
    help: [
      "  unfreeze <name>            allow payments again. Needs the owner key.",
    ],
  },
];

export const USAGE = [
  "usage: cli.ts <command> ...",
  "",
  ...COMMANDS.flatMap((c) => c.help),
  "  --help                     this text",
].join("\n");
