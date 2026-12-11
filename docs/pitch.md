# AgentSpend
The AI agent pays only invoices a known supplier signed
On-chain spending accounts for AI agents on Cardano
Cardano DevX Hackathon 2026
AgentSpend Labs

---

# AgentSpend
- The agent pays only an invoice that a known supplier signed. Each invoice pays once, to its named payee, before it is due
- Why not an allow-list? Amount, payee and due date are bound to the supplier's signature and cannot be swapped or replayed
- The business opens a smart account and gives its agent a key that can only pay
- Caps per invoice and per period, owner co-sign above a threshold, and a freeze switch
- The Cardano ledger enforces every rule, so a jailbroken model cannot overspend

---

# The problem
- Businesses want AI agents to pay suppliers, but one key can empty an account
- Agents have been tricked out of funds. Freysa paid out about $47K in 2024 after a crafted prompt. AIXBT lost about $106K in 2025 to fake queued instructions. Grok and Bankrbot lost over $150K in 2026 to a prompt injection
- Turnkey, Privy and Fireblocks enforce policy off chain. Coinbase CDP spend permissions and Zodiac Roles enforce limits and payees on chain. None asks the supplier to sign each invoice
- Business email compromise, which includes fake supplier invoices, cost businesses $3.05B in 2025 (FBI IC3)
Sources: The Block (Freysa), AI Incident Database 1003 (AIXBT), BeInCrypto (Grok and Bankrbot), the Coinbase, Zodiac, Turnkey, Privy and Fireblocks documentation, FBI IC3 2025 Internet Crime Report

---

# How it works
- Built on the ContractsLibrary smart wallet. Its period limit, fee cap, asset allow and Settings scripts are used unchanged
- New: the `invoice_mandate` validator, the off-chain library, the MCP server, the agent and the dashboard
![How the parts fit](pitch/architecture.svg)

---

# Who signs, and how the invoice arrives
- The supplier makes a key pair once with `supplier-key`. The owner registers its public key, with caps, when opening the account
- The supplier signs payee, amount, nonce and due date. The dashboard tool needs only the account id. The `invoice` command also needs the owner's account file, a chain connection and `MNEMONIC`
- The signed JSON file reaches the agent through an inbox, a folder or an https address
- Each payment carries a receipt datum naming the invoice. It proves payment because the account only pays against a supplier-signed invoice in that transaction. Check the transaction spent from the account, not the datum alone
- In the dashboard the price is one key and one signing step

---

# Built with the toolkit
- Scaffolded with cardano-init
- Aiken: `invoice_mandate` is a withdraw-0 script that plugs into the ContractsLibrary smart wallet beside the library's period limit, fee cap and asset allow scripts
- MeshJS: the off-chain package builds and submits every transaction. The freeze uses the library's Settings contract from `@contracts-library/meshjs`
- Yaci DevKit: CI runs the end-to-end test on a Yaci DevKit devnet

---

# Works with any AI model
- MCP server: Claude, Cursor and Gemini CLI connect with one config entry. ChatGPT connects through the HTTP transport
- Demo agent on the Vercel AI SDK: Anthropic, OpenAI, Google, Mistral, xAI and DeepSeek, plus Ollama, LM Studio, OpenRouter and vLLM
- Refusals come back with the package's diagnosis of the broken rule, so the agent can explain them

---

# Demo
- Runs with no keys. A simulated chain in memory runs the real compiled validators
- An honest invoice is paid
- Overpay, forged supplier, replay, expired invoice, swapped payee and a prompt-injection memo are refused
- An invoice above the co-sign threshold, without the owner's signature, is refused too
- In jailbroken mode the agent skips its own checks and tries all seven. The validators still refuse each one

---

# Try it
- `just frontend` runs the dashboard in demo mode with no keys: sign an invoice, pay it, try an attack, freeze the account
- `just -f agent/Justfile demo-sim` runs the jailbroken agent demo
- `just test` runs every test
![The dashboard in demo mode](pitch/dashboard.png)

---

# Live on Cardano preprod
- The account has been live on preprod since 11 December 2026, read back from the chain
- The owner funded it with 200 ADA. Terms: one supplier, up to 50 ADA per invoice, owner co-signature above 30 ADA, 100 ADA per supplier and per 24 hours
- The agent paid the honest invoice: 10 ADA to the supplier's payee, in transaction c4fcd2e38e
- The account holds 192.07 ADA, 10 ADA is spent in the 24-hour period that began on 11 December 2026 (UTC), the supplier's last nonce is 1 and the account is not frozen

---

# The preprod node refuses an overpay
- In the jailbroken run, the package checked eight invoices locally before submitting: the seven attacks and the honest invoice again as a replay. All failed and nothing was sent
- Then the overpay (60 ADA, over the 50 ADA cap and over the 30 ADA co-sign threshold) was built with those checks off, signed with the agent key and sent to the preprod node through Koios. The node refused it
- The failing script is `invoice_mandate`. The node prints no reason, so the broken rules are known from the invoice
- A transaction marked valid must pass its scripts, so the node rejects it before a block and takes no collateral. It was never on chain

---

# Every attack has a negative test
- 77 Aiken, 78 off-chain (one of them on a devnet), 37 agent and 58 dashboard tests, 4 browser smoke tests and 3 devnet scripts that CI runs
- Forged signature, replay, swapped payee, over-cap, wrong account and frozen each have a negative test that expects a refusal. The agent demo then tries seven attacks on the real validators
- Fee drain has no negative test of its own yet. The fee cap is a library script that we reuse unchanged
- Double satisfaction is closed by per-invoice receipt datums

---

# Known limits
- Nonces rise strictly per supplier. Paying a later invoice first makes an earlier one unpayable: a denial, not a theft
- A supplier's key is its own to guard. A leaked key can invoice up to that supplier's caps until the owner zeroes them or freezes the account
- The owner key sets suppliers, caps and the freeze, so it needs care
- The contracts library is pre-release and not audited, and neither is `invoice_mandate`. Library versions are pinned

---

# Who pays, and how it could earn
- Buyer: a small business running an AI accounts-payable agent that pays supplier invoices
- Price, an assumption and not built: 0.25% per paid invoice, at least $0.10 and at most $2, collected in the payment transaction
- Coinbase CDP spend permissions and Zodiac Roles already enforce limits and payees on chain. Only AgentSpend requires the supplier's signature over payee, amount, nonce and due date. x402 and Masumi are payment rails it could sit on, and nothing here uses them yet

---

# Why now, why Cardano
- AlphaGrowth's Cardano DeFi assessment scored Cardano 51.3 out of 100, and its multisig, smart account and treasury tooling 43.8
- McKinsey estimates agents could mediate $3T to $5T of global consumer commerce by 2030. Chainalysis counted more than 138M x402 payments on Base by mid-2026
- eUTxO lets every rule be checked before signing, so a refused payment costs nothing
Sources: AlphaGrowth Cardano DeFi assessment, McKinsey (October 2025), Chainalysis (October 2026)

---

# Next, and the team
- Mainnet with stablecoin invoices (USDM, USDA, iUSD)
- Masumi agents as payees
- Supplier portal and accounting exports
Team: AgentSpend Labs. Aurelio Amoroso, builder
github.com/Aureliolo/agentspend
