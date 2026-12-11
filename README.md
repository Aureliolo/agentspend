# AgentSpend

AgentSpend gives an AI agent a spending account on Cardano. The agent can pay only invoices signed by approved suppliers, within per-supplier caps, and only while the owner has not frozen the account. The chain enforces every limit, so a jailbroken model or a stolen agent key cannot overspend.

The account is a [ContractsLibrary](https://github.com/input-output-hk/contracts-library) smart wallet. Each payout also runs our `invoice_mandate` validator, a withdraw-0 script that checks the invoice signature, payee, amount, due date, replay protection and the freeze flag. Any AI model can drive it through an MCP server.

## How the parts fit

```
supplier --signs invoice--> inbox ---> MCP server (agent key) --pay tx--> smart wallet
                                            ^                                |
        any AI model (MCP client) ----------+                  invoice_mandate + library scripts
                                                                             |
owner --CLI: open, fund, freeze. Dashboard also edits suppliers-----------> chain
```

| Folder | What it holds |
|---|---|
| `on-chain/` | The `invoice_mandate` validator in Aiken. Writes `blueprint/plutus.json`. |
| `off-chain/` | The MeshJS library and command line: open, deploy, fund, pay, freeze. |
| `agent/` | The MCP server and a demo agent. See [agent/README.md](agent/README.md). |
| `frontend/` | The owner's dashboard (Vite and React). |
| `devnet/` | Yaci DevKit setup and the end-to-end test. See [devnet/README.md](devnet/README.md). |
| `spec/` | The protocol specification. See [spec/agentspend.md](spec/agentspend.md). |

## Prerequisites

- [Aiken](https://aiken-lang.org) v1.1.24 (set in `on-chain/aiken.toml`)
- [just](https://just.systems) 1.59.0
- Node.js 24.15 or newer on the 24 line, 22.22.2 or newer on the 22 line, or 26 and later (CI runs 24), with npm.
- A POSIX shell for the Justfile recipes. On Windows, use Git Bash.
- On Linux, Chromium's system libraries for the browser smoke test: `npx playwright install --with-deps chromium`
- Yaci DevKit (`npm install -g @bloxbean/yaci-devkit`) for the devnet test and the devnet agent demo. It runs on Linux x64 and macOS arm64 only.

## Quick start

```bash
just build            # on-chain first, so the blueprint exists, then every component
just test             # on-chain, off-chain, agent and frontend tests, plus the browser smoke test
just frontend         # the dashboard on a local port, in demo mode with no keys
```

`just test` always runs the Aiken tests, the off-chain tests (including the in-memory ledger tests), the agent tests, the dashboard tests and the headless browser smoke test. The devnet end-to-end tests need Yaci DevKit, which runs on Linux x64 and macOS arm64 only. They are the devnet smoke test and the off-chain devnet test. Without a usable install `just test` ends with a loud notice that they were skipped. On a supported platform with it installed, they run here too. The [CI workflow](.github/workflows/ci.yml) installs Yaci DevKit on Linux and runs every test, devnet test included, on every push.

### Try the dashboard

Run `just frontend` and open the local address it prints. Demo mode needs no keys. Then click through three steps. In **Supplier tool**, sign an invoice. Submit it as the agent, and see it paid in **Payments**. Then try an attack, such as an amount over the supplier's cap or the same invoice twice, or freeze the account in **Account**, and watch **Agent activity** show the refusal.

Demo mode runs the real invoice signing and checking against a simulated chain in the browser. It needs no wallet and no key.

### Agent demo

No keys needed, and no chain is contacted. This runs the agent on a simulated chain held in memory, with the real compiled validators. It pays the honest invoice, then shows a jailbroken agent being refused by the validators on all seven attacks, each with the rule it broke (the library's diagnosis of the refusal):

```bash
just -f agent/Justfile demo-sim       # also what "demo" does when there is no agent/.env
just -f agent/Justfile mcp-sim        # the MCP server on the same simulated chain, for any MCP client
```

For a real chain, use a local devnet (`just -f devnet/Justfile dev`), or preprod once `agent/.env` is filled (see below). On preprod the owner wallet also needs about 300 test ADA:

```bash
cp agent/.env.example agent/.env      # set AGENT_MNEMONIC and OWNER_MNEMONIC (DEMETER_API_KEY is optional)
just -f agent/Justfile setup          # opens the demo account, prints the agent address
# on preprod, send about 10 test ADA to that address as one plain UTxO before the next step
just -f agent/Justfile inbox          # one honest invoice, six attacks and one invoice that needs the owner's co-signature
just -f agent/Justfile demo           # pays the honest one, explains the refusals
just -f agent/Justfile demo jailbroken
just -f agent/Justfile dev            # the MCP server on stdio
```

With no model key set, a scripted agent makes the same calls. With one set, the model reads the inbox, so the invoices and prompts go to its provider. [agent/README.md](agent/README.md) shows how to plug the server into Claude, Cursor, Gemini CLI or a local model.

### Devnet end-to-end test

```bash
just test-integration
```

It starts a throwaway Yaci DevKit chain, runs the test and tears it down. It skips and says so when `yaci-devkit` is missing or the platform is unsupported, unless `CARDANO_INIT_REQUIRE_DEVNET=1` is set, which makes it fail. CI runs it on Linux.

### The gate

`just gate` builds, tests and lints every component, then checks for new copied code. It is what CI runs.

## Preprod

The network is set by `CARDANO_NETWORK` in the root `.env`. It is `preprod`. The root `.env` holds only connection details. Secrets live in files that git ignores:

| File | Holds |
|---|---|
| `off-chain/.env.local` | For the off-chain command line: an optional `DEMETER_API_KEY` (blank uses the public Koios API, with lower rate limits), `MNEMONIC` (the owner wallet), `AGENT_MNEMONIC` (the agent wallet). Copy it from `off-chain/.env.example`. |
| `agent/.env` | An optional `DEMETER_API_KEY` (blank uses the public Koios API, with lower rate limits), `AGENT_MNEMONIC`, `OWNER_MNEMONIC`, the optional model settings and `AGENT_MCP_TOKEN`. Copy it from `agent/.env.example`. |
| `frontend/.env` | `VITE_BLOCKFROST_KEY`, a Blockfrost preprod project id. Leave it blank for demo mode. Live mode also needs a CIP-30 browser wallet extension on preprod, such as Lace or Eternl. Copy it from `frontend/.env.example`. |

Use throwaway wallets funded from the preprod faucet. Run `just build` once first, since the commands read the built blueprint. They run from the repository root:

```bash
just -f off-chain/Justfile supplier-key
just -f off-chain/Justfile open demo <supplierPublicKey>:<maxPerInvoice>:<cosignAbove>:<maxPerPeriod> --fund 100000000
just -f off-chain/Justfile fund demo 50000000
```

`supplier-key` makes an Ed25519 key pair for a supplier. Pass only its `publicKey` to `open`. `open` deploys the scripts, mints the wallet and launches the Settings instance that holds the freeze flag. There is no separate settings command. Amounts are in lovelace. `open` already deploys every script, so `deploy demo` is only a repair command that puts any missing script back into its reference UTxO. The account is saved to `deployments/preprod/demo.json`. A supplier makes an invoice with `just -f off-chain/Justfile invoice <name> <payee> <amount> <nonce> --key-file supplier.json`, which signs it with the supplier's secret key (the `secretKey` from `supplier-key`, held in the file or in `SUPPLIER_SECRET_KEY`) and prints the signed invoice as JSON. Save that to a file and `pay` takes it. The remaining commands are `pay`, `state`, `history`, `freeze` and `unfreeze`. Each takes the account name, and `just -f off-chain/Justfile --list` shows them all.

### Preprod deployment

The deployed addresses follow.

## Security model and known limits

The owner controls the supplier list, the caps and the freeze. The agent holds one key. It can sign payouts and has no other power. A supplier's signature is the only thing that makes an invoice payable, and each invoice pays once.

Known limits:

- Each account locks about 87.6 ADA for good. Its scripts sit in reference UTxOs at an always-fail address, so nobody can spend them or take the scripts away.
- A freeze takes effect only once its transaction lands. A payment already in the mempool can still go through.
- Cost grows quadratically with the number of invoices in one transaction, so keep batches small.
- The contracts library is pre-release and not audited. Neither is `invoice_mandate`.
- The dashboard's provider key is compiled into the browser bundle and anyone who opens the page can read it. Use a key made for preprod only.
- The agent wallet needs ADA of its own for fees and collateral.

## Team

Aurelio Amoroso

## Licence

Apache-2.0, see `LICENSE`.
