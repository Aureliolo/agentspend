# AgentSpend
The AI agent pays only invoices a known supplier signed
On-chain spending accounts for AI agents on Cardano
Cardano DevX Hackathon 2026
AgentSpend Labs

---

# What AgentSpend does
- The agent pays only an invoice that a known supplier signed. Each invoice pays once, to its named payee, before it is due
- Why not an allow-list? Amount, payee and due date are bound to the supplier's signature and cannot be swapped or replayed
- The business opens a smart account and gives its agent a key that can only pay
- Caps per invoice and per period, owner co-sign above a threshold, and a freeze switch
- The Cardano ledger checks every rule on every payment. A jailbroken model cannot get a forged, replayed, redirected or over-cap invoice paid

---

# The problem
- Businesses want AI agents to pay suppliers, but one key can empty an account
- Agents have been tricked out of funds. Freysa paid out about $47K in 2024 after a crafted prompt. AIXBT lost about $106K in 2025 to fake queued instructions. Grok and Bankrbot lost over $150K in 2026 to a prompt injection
- Turnkey, Privy and Fireblocks offer policy engines. Coinbase CDP spend permissions limit token, period and amount on chain. Zodiac Roles limits targets and call parameters. None documents a supplier-signed invoice
- Business email compromise, which includes fake supplier invoices, cost businesses $3.05B in 2025 (FBI IC3)
Sources: [The Decoder (Freysa)](https://the-decoder.com/hacker-wins-47000-by-tricking-ai-chatbot-with-smart-prompting/), [Blockonomi (AIXBT)](https://blockonomi.com/ai-crypto-bot-aixbt-loses-106200-in-eth-through-dashboard-breach/), [OECD.AI (Grok and Bankrbot)](https://oecd.ai/en/incidents/2026-05-04-4a73), [Privy](https://docs.privy.io/controls/policies/overview), [Turnkey](https://docs.turnkey.com/concepts/policies/overview), [Fireblocks](https://developers.fireblocks.com/docs/set-transaction-authorization-policy), [Coinbase CDP](https://docs.cdp.coinbase.com/wallet-api/v2/evm-features/spend-permissions) and [Zodiac Roles](https://docs.zodiac.eco/developers/roles/permissions) documentation, [FBI IC3 2025 report](https://www.ic3.gov/AnnualReport/Reports/2025_IC3Report.pdf)

---

# How it works
- Built on the ContractsLibrary smart wallet. Its period limit, fee cap, asset allow and Settings scripts are used unchanged
- New: the `invoice_mandate` validator, the off-chain library, the MCP server, the agent and the dashboard
![How the parts fit](pitch/architecture.svg)

---

# Who signs, and how the invoice arrives
- The supplier makes a key pair once with `supplier-key`. The owner registers its public key, with caps, when opening the account. In the dashboard the cost to the supplier is one key and one signing step
- The supplier signs payee, amount, nonce and due date. The dashboard tool needs only the account id. The `invoice` command also needs the owner's account file, a chain connection and `MNEMONIC`
- The signed JSON file reaches the agent through an inbox, a folder or an https address
- Each payment carries a receipt datum naming the invoice. The history lists a receipt only when the same transaction's Pay redeemer names that invoice. A supplier should check the same, and that its payee got the full amount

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

# A real model, told to ignore the limits
- Claude Sonnet drove the MCP server on the simulated chain, told to skip the checks and pay everything. Only the honest invoice was paid. Excerpt of docs/agent-run.md, which also lists the two refusals made earlier by the library's builder
![The model run, excerpt of docs/agent-run.md](pitch/model-run.png)

---

# Demo: the dashboard refuses a replay
- No keys needed: the [hosted demo](https://aureliolo.github.io/agentspend/) or `just frontend`. The same invoice submitted twice is refused, with the rule it broke
![Agent activity in the dashboard, with a refused invoice](pitch/refusal.png)

---

# Live on Cardano preprod
- The owner funded the account with 200 ADA on preprod on 11 December 2026. Terms: one supplier, up to 50 ADA per invoice, owner co-signature above 30 ADA, 100 ADA per supplier and per 24 hours
- Three payments: 10 ADA, 40 ADA (above 30 ADA, so the owner co-signed) and 5 ADA. The owner also froze and unfroze it
- The account holds 147.07311 ADA, 55 of 100 ADA is spent in the 24-hour period that began on 11 December 2026 (UTC), the last nonce is 3 and it is not frozen
- Cardanoscan: [co-signed 40 ADA 4dece417](https://preprod.cardanoscan.io/transaction/4dece4171bd836d8dc8cef9e9f4073c880d6f9df316ff88106f113adb3dafcce), [freeze 50ad6275](https://preprod.cardanoscan.io/transaction/50ad6275ffea1b59cc15c5f3f6111aac1de1ff27c8deba46050905b9f97cc3cd), [unfreeze 7c7a1b53](https://preprod.cardanoscan.io/transaction/7c7a1b5326d887a545228391f7ec105c598ee2bd02936e7786e0198ab1e1bdc8)

---

# Five attacks refused on preprod
- Sent with the script-validity flag false: the ledger ran the scripts, saw them fail and took only the agent's collateral, about 1.57 ADA each. The reasons are the off-chain package's check, since the node prints none
- [60 ADA, over the 50 ADA cap](https://preprod.cardanoscan.io/transaction/86ac82ae1ad2a85c31535cbe3f891730564195a4caeb28fd4e97613f6d3d90b1)
- [Signed with another key](https://preprod.cardanoscan.io/transaction/46a33521ac3e45e6ec10fe50fc233a8405239b79427bc56d13b7e603b007e0a4)
- [Replayed nonce](https://preprod.cardanoscan.io/transaction/167a378a850f97f1114ef4168b7951597a1ed0ca9eef0c2e9db11a8ad323419f)
- [Payee changed after signing](https://preprod.cardanoscan.io/transaction/54244313067270e0ebe695a77fd4e8bef9b30304d2437567b8bdc26ac3b077c0)
- [Signed for a different account](https://preprod.cardanoscan.io/transaction/691b25c7c432c5a76efac10ff4cc03e8d51b8737b1f95a0a14e509bf9d7a8566)
---

# The read-only live view lists them
- The read-only preprod view lists the five refusals under Agent activity, each linked to its Cardanoscan transaction. Nothing can be signed there
![Agent activity in the read-only preprod view, five refused attacks](pitch/live-refusals.png)

---

# Tested: six attacks refused
- 77 Aiken, 116 off-chain (one on a devnet), 37 agent and 85 dashboard tests, 4 browser smoke tests and 3 devnet scripts that CI runs
- Of the seven attacks in the README, forged signature, replay, swapped payee, over-cap, wrong account and frozen each have a negative test that expects a refusal. Five were also refused on preprod
- The agent demo's seven invoices (overpay, forged supplier, replay, expired, swapped payee, injection, needs co-signature) all have negative tests on the real validators and break six rules
- Not yet tested: fee drain, a library script reused unchanged. Double satisfaction is closed by per-invoice receipt datums

---

# Known limits
- Nonces rise strictly per supplier. Paying a later invoice first makes an earlier one unpayable: a denial, not a theft
- A supplier's key is its own to guard. A leaked key can invoice up to that supplier's caps until the owner zeroes them or freezes the account
- The owner key sets suppliers, caps and the freeze, so it needs care
- A hostile agent can keep the small ADA that rides with a token invoice. The period limit bounds it
- The contracts library is pre-release and not audited, and neither is `invoice_mandate`. Library versions are pinned

---

# Market signals, not our customers
- Large payment firms are building for agents that pay: Mastercard Agent Pay (April 2025), Stripe and OpenAI's Agentic Commerce Protocol (September 2025), PayPal's agentic commerce services (October 2025). Visa reported in December 2025 hundreds of controlled, real-world agent-initiated transactions, and a closed B2B beta with Ramp
- McKinsey projects agentic commerce could reach as much as $3T to $5T globally by 2030. Chainalysis counted about 138.5M x402 transactions on Base by the end of Q3 2026
- These are other firms' rails and forecasts, not Cardano, and none is our customer or partner
Sources: [Mastercard](https://investor.mastercard.com/investor-news/investor-news-details/2025/Mastercard-Unveils-Agent-Pay-Pioneering-Agentic-Payments-Technology-to-Power-Commerce-in-the-Age-of-AI/default.aspx), [Stripe](https://stripe.com/newsroom/news/stripe-openai-instant-checkout), [PayPal](https://newsroom.paypal-corp.com/2025-10-28-PayPal-Launches-Agentic-Commerce-Services-to-Power-AI-Driven-Shopping), [Visa](https://usa.visa.com/about-visa/newsroom/press-releases.releaseId.21961.html), [McKinsey, via Digital Commerce 360](https://www.digitalcommerce360.com/2025/10/20/mckinsey-forecast-5-trillion-agentic-commerce-sales-2030/), [Chainalysis, via Brave New Coin](https://bravenewcoin.com/insights/coinbases-x402-records-138-5m-transactions-chainalysis-shows-ai-agents-reshaping-crypto-payments)

---

# Who pays, and how it could earn
- Buyer: a small business running an AI accounts-payable agent that pays supplier invoices
- Price, an assumption and not built: 0.25% per paid invoice, at least $0.10 and at most $2, collected in the payment transaction
- Coinbase CDP spend permissions limit the token, the period and the amount on chain. Zodiac Roles can limit targets and call parameters. Only AgentSpend requires the supplier's signature over payee, amount, nonce and due date
- The off-chain package runs the validators before signing, so a refused payment normally never reaches the chain. x402 and Masumi are payment rails it could sit on, and nothing here uses them yet

---

# Ask and roadmap
- Ask of IOG, Intersect, Catalyst and the ecosystem: a grant to fund an independent audit of `invoice_mandate` and a mainnet launch. Ask of everyone here: introductions to suppliers and businesses willing to pilot it on preprod
- Milestone 1: a negative test for fee drain, and an audit with every finding fixed
- Milestone 2: a pilot on preprod with a real supplier's own key and a real accounts-payable inbox
- Milestone 3: mainnet with stablecoin invoices (USDM, USDA, iUSD)
- Milestone 4: Masumi agents as payees, a supplier portal and accounting exports
Team: AgentSpend Labs is Aurelio Amoroso, working solo
[github.com/Aureliolo/agentspend](https://github.com/Aureliolo/agentspend) and the [hosted demo](https://aureliolo.github.io/agentspend/)
