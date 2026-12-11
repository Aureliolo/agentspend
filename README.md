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

Live on Cardano preprod since 11 December 2026. Everything below was read back from the chain.

| What | Value |
|---|---|
| Account | wallet token `edf245d62cf8f317be96bced25d4cc5b714d7d7ae2554e447111b3766106098f` under policy `a5a5718e2a2eb93fa2b0d3448496dc8f96ce18ffc569146afe16492c` |
| Wallet script and address | `a5a5718e2a2eb93fa2b0d3448496dc8f96ce18ffc569146afe16492c`, `addr_test1wzj62uvw9ghtj0azkrf5fpykmj8ednscllzkj9r2lctyjtqtm6k3p` |
| `invoice_mandate` script | `594f180772b44294a4809cf19ed819083f6e966d2dae75f5f997653d` |
| Settings (freeze flag) | token `73657474696e6773` under policy `4000d6a6a93f4556709b3550f9d614deeec1ac9a8d92304dd586f55b`, at `addr_test1wpqqp44x4yl524nsnv64p7wkzn0wasdvn2xeyvzd6kr02kcwatpz5` |
| Reference scripts | mandate, period limit and fee cap in `d7e7a44d…29da` outputs 0 to 2. Wallet and asset allow in `c2c0034f…81ab` outputs 0 and 1. All sit at `addr_test1wpv55ve0jge5nmvk3r7l7htuuz98sf39dptrczgy888s92qk22tae`, which nobody can spend |
| Terms | one supplier, up to 50 ADA per invoice, owner co-signature above 30 ADA, 100 ADA per supplier and per 24 hours |

Demo transactions:

| What it did | Transaction |
|---|---|
| Deploy the reference scripts (mandate, period limit, fee cap) | [`d7e7a44db5`](https://preprod.cardanoscan.io/transaction/d7e7a44db52644adc3cc1c79261df861389677afa71194ec895c56f8488c29da) |
| Deploy the reference scripts (wallet, asset allow) | [`c2c0034f58`](https://preprod.cardanoscan.io/transaction/c2c0034f58a6ed31c2db2ca020a6f98193ca2c5eed0882150edbba323c6381ab) |
| Launch Settings (the freeze flag), minting its token | [`3ffc2fb4ad`](https://preprod.cardanoscan.io/transaction/3ffc2fb4add37d8718f9557faf6f1d665ba4c2a83d60184911b017a4d7587fdd) |
| Mint the smart wallet | [`adde1ce438`](https://preprod.cardanoscan.io/transaction/adde1ce43819b37c187c17a64ac655d1f9b9049a96bf88d01a681e2ad49ac195) |
| Owner funds the account with 200 ADA | [`e1e7122da6`](https://preprod.cardanoscan.io/transaction/e1e7122da6aa2339ed98ad12a5ad85ac0df237e7f01ebb6f83c297aa90598b66) |
| Owner sends 10 ADA to the agent wallet for fees and collateral | [`93aee6aa90`](https://preprod.cardanoscan.io/transaction/93aee6aa9028d90abc33564676e5820a88232ca32760fe6bad3beb126b0ed11b) |
| Agent pays the honest invoice, 10 ADA to the supplier's payee | [`c4fcd2e38e`](https://preprod.cardanoscan.io/transaction/c4fcd2e38ef1d6f4c3785ef69e23f66693165c5d39733cb39dd2a5935f9f3f49) |

The attacks are refused before anything is submitted. The agent builds each payment, and the library runs the validator scripts on it against the live preprod state. In the jailbroken run all eight invoices failed that way, the seven attacks and the honest invoice again as a replay, and no transaction went out. Here is the refusal for the overpay:

```
REFUSED 02-overpay.json  refused by the validator: script evaluation failed. Library diagnosis, from its own check of the same rules: Invoice 2 from supplier e9638073: The amount is above what the owner allows this supplier per invoice. The amount needs the owner to co-sign, which the agent cannot do.
```

The state read back from the chain agrees with the one payment. The account holds 192.07 ADA, 10 ADA is spent in the current period, the supplier's last nonce is 1 and the account is not frozen. The payment history lists the one transaction above.

To see the account yourself, with no keys, ask the public Koios API for the wallet address and for the payment transaction:

```bash
curl -s -X POST https://preprod.koios.rest/api/v1/address_info -H 'content-type: application/json' \
  -d '{"_addresses":["addr_test1wzj62uvw9ghtj0azkrf5fpykmj8ednscllzkj9r2lctyjtqtm6k3p"]}'
curl -s -X POST https://preprod.koios.rest/api/v1/tx_info -H 'content-type: application/json' \
  -d '{"_tx_hashes":["c4fcd2e38ef1d6f4c3785ef69e23f66693165c5d39733cb39dd2a5935f9f3f49"]}'
```

The first shows the account's balance, 192.07 ADA. The second shows the 10 ADA output to the supplier's payee.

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
