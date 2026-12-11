# AgentSpend
On-chain spending accounts for AI agents
Cardano DevX Hackathon 2026
AgentSpend Labs

---

# The problem
- Businesses want AI agents to pay suppliers, but one agent key can empty an account
- Agents have been tricked out of funds. Freysa paid out about $47K in 2024 after a crafted prompt. AIXBT lost about $106K in 2025 when an attacker queued fake instructions through its dashboard. Grok and Bankrbot lost over $150K in 2026 to a prompt injection
- Agent wallets such as Coinbase CDP, Turnkey, Privy and Fireblocks enforce policy in the provider's own infrastructure, not on the chain
- Business email compromise, which includes fake supplier invoices, cost businesses $3.05B in 2025 (FBI IC3)
Sources: The Block (Freysa), AI Incident Database 1003 (AIXBT), BeInCrypto (Grok and Bankrbot), the Coinbase, Turnkey, Privy and Fireblocks documentation, FBI IC3 2025 Internet Crime Report

---

# AgentSpend
- The business opens a smart account and gives its agent a key that can only pay
- Suppliers sign each invoice. The agent can pay a signed invoice once, to the named payee, before it is due
- Caps per invoice and per period, owner co-sign above a threshold, and a freeze switch
- The Cardano ledger enforces every rule, so a jailbroken model cannot overspend

---

# How it works
- Built on the ContractsLibrary smart wallet: one account, many rules
- New: the `invoice_mandate` validator checks supplier signatures, replay nonces, due dates, payees, caps and the owner co-sign
- Every payment carries an on-chain receipt datum, which is the supplier's proof of payment
![How the parts fit](pitch/architecture.svg)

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

# Security
- 76 validator tests pass: 10 property tests for the invariants and 66 unit tests, 44 of which expect a refusal
- Feature branches get an adversarial review, and CI runs the end-to-end tests on a local devnet
- Double satisfaction is closed by per-invoice receipt datums
- Supplier keys and caps live in the account's on-chain state, and only the owner can change them. A payment can only raise a supplier's nonce
- Known limit: the contracts library is pre-release and not audited. Neither is `invoice_mandate`

---

# Who pays, and how it could earn
- Businesses running AI agents for procurement, subscriptions, cloud and API bills
- Agent platforms that need spend controls their customers can verify
- Cardano treasuries and DAOs paying contributors from signed invoices
- Planned pricing, not built yet: 0.25% per paid invoice, at least $0.10 and at most $2, collected in the payment transaction
- Planned: $49 a month per account for alerts and supplier onboarding on top of the dashboard
- For scale, Ramp charges $15 for a domestic wire and $20 for an international one, and $0.59 for ACH, the same as BILL
Sources: Ramp help centre, BILL pricing page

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
