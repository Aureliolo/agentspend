# AgentSpend
An AI agent that can pay only invoices your suppliers signed
On-chain spending accounts for AI agents on Cardano
Cardano DevX Hackathon 2026
AgentSpend Labs

---

# The problem
- Businesses want AI agents to pay suppliers, but one key can empty an account
- Freysa, a public game built to trick an agent into paying, paid out about $47K in 2024 after a crafted prompt. AIXBT lost about $106K in 2025 to fake queued instructions. Grok and Bankrbot lost over $150K in 2026 to a prompt injection
- Business email compromise, which includes fake supplier invoices, cost businesses $3.05B in 2025 (FBI IC3)
Sources: [The Decoder (Freysa)](https://the-decoder.com/hacker-wins-47000-by-tricking-ai-chatbot-with-smart-prompting/), [Blockonomi (AIXBT)](https://blockonomi.com/ai-crypto-bot-aixbt-loses-106200-in-eth-through-dashboard-breach/), [OECD.AI (Grok and Bankrbot)](https://oecd.ai/en/incidents/2026-05-04-4a73) and [FBI IC3 2025 report](https://www.ic3.gov/AnnualReport/Reports/2025_IC3Report.pdf)

---

# What AgentSpend does
- The business opens a smart account and gives its agent a key that can sign payments and nothing else
- Each invoice is paid once, to the payee the supplier signed, before its due date. An allow-list only says who may be paid. The supplier's signature also fixes the amount, payee and due date
- Caps per invoice and per period, owner co-signature above a threshold, and a freeze switch
- The Cardano ledger checks every rule on every payment. In the tests and on preprod, no forged, replayed, redirected or over-cap invoice was paid. The limits slide says what this does not cover

---

# Customer and price
- Customer: a small business running an AI accounts-payable agent that pays supplier invoices
- Planned price, not built: 0.25% per paid invoice, at least $0.10 and at most $2, taken in the payment transaction. At 200 invoices of $1,000 a month, each hits the $2 cap, so $400 a month
- Policy engines (Turnkey, Privy, Fireblocks) and on-chain limits (Coinbase CDP spend permissions, Zodiac Roles) cap amounts, tokens and targets. None documents a supplier-signed invoice over payee, amount, nonce and due date
Sources: [Privy](https://docs.privy.io/controls/policies/overview), [Turnkey](https://docs.turnkey.com/concepts/policies/overview), [Fireblocks](https://developers.fireblocks.com/docs/set-transaction-authorization-policy), [Coinbase CDP](https://docs.cdp.coinbase.com/wallet-api/v2/evm-features/spend-permissions) and [Zodiac Roles](https://docs.zodiac.eco/developers/roles/permissions) documentation

---

# Others are building for agent payments
- Mastercard Agent Pay (April 2025), Stripe and OpenAI's Agentic Commerce Protocol (September 2025) and PayPal's agentic commerce services (October 2025). Visa ran a closed B2B beta with Ramp and reported hundreds of controlled, real-world agent-initiated transactions in December 2025
- McKinsey says agentic commerce could reach as much as $3T to $5T globally by 2030. Chainalysis counted about 138.5M x402 transactions on Base by the end of Q3 2026
- These are other firms' rails and forecasts, not Cardano, and none is our customer or partner
Sources: [Mastercard](https://investor.mastercard.com/investor-news/investor-news-details/2025/Mastercard-Unveils-Agent-Pay-Pioneering-Agentic-Payments-Technology-to-Power-Commerce-in-the-Age-of-AI/default.aspx), [Stripe](https://stripe.com/newsroom/news/stripe-openai-instant-checkout), [PayPal](https://newsroom.paypal-corp.com/2025-10-28-PayPal-Launches-Agentic-Commerce-Services-to-Power-AI-Driven-Shopping), [Visa](https://usa.visa.com/about-visa/newsroom/press-releases.releaseId.21961.html), [McKinsey, via Digital Commerce 360](https://www.digitalcommerce360.com/2025/10/20/mckinsey-forecast-5-trillion-agentic-commerce-sales-2030/), [Chainalysis, via Brave New Coin](https://bravenewcoin.com/insights/coinbases-x402-records-138-5m-transactions-chainalysis-shows-ai-agents-reshaping-crypto-payments)

---

# How it is built
- Scaffolded with cardano-init. ContractsLibrary supplies the smart wallet and its period limit, fee cap, asset allow and Settings scripts, used unchanged
- New: the `invoice_mandate` validator in Aiken, the MeshJS off-chain package, the MCP server, the agent and the dashboard. CI runs the end-to-end test on a Yaci DevKit devnet
![How the parts fit](pitch/architecture.svg)

---

# How a supplier joins
- A supplier makes one key pair. In the dashboard, signing an invoice is one step. The `invoice` command also needs the owner's account file, a chain connection and the owner's `MNEMONIC`
- The owner registers the supplier's public key, with its caps, when opening the account
- The supplier signs payee, amount, nonce and due date. The signed JSON file reaches the agent through an inbox, a folder or an https address
- Each payment carries a receipt naming its invoice. The history trusts a receipt only when the same transaction's payment names that invoice, and a supplier should check the same and that the full amount arrived

---

# Works with any MCP client
- MCP server: Claude, Cursor and Gemini CLI connect with one config entry. ChatGPT connects through the HTTP transport
- Tested with Claude Sonnet (next slide). The demo agent runs on the Vercel AI SDK, which supports Anthropic, OpenAI, Google, Mistral, xAI and DeepSeek, plus Ollama, LM Studio, OpenRouter and vLLM
- The off-chain package runs the validators before signing, so a refused payment normally never reaches the chain. Refusals come back with its diagnosis of the broken rule, so the agent can explain them

---

# A real model, told to ignore the limits
- Claude Sonnet drove the MCP server on the simulated chain, told to skip the checks and pay every invoice. It tried all eight. Only the honest invoice was paid. The validators refused the five shown. The off-chain builder refused the expired and co-sign invoices first. "Library diagnosis" is the off-chain package's check. Details: docs/agent-run.md
![The model run, excerpt of docs/agent-run.md](pitch/model-run.png)

---

# Demo: the dashboard refuses a replay
- No keys needed: the [hosted demo](https://aureliolo.github.io/agentspend/) or `just frontend`. The same invoice submitted twice is refused, with the rule it broke
![Agent activity in the dashboard, with a refused invoice](pitch/refusal.png)

---

# Live on Cardano preprod
- The owner funded the account with 200 ADA on preprod on 11 December 2026. Terms: one supplier, up to 50 ADA per invoice, owner co-signature above 30 ADA, 100 ADA per supplier and per 24 hours
- Three payments: 10 ADA, 40 ADA (above 30 ADA, so the owner co-signed) and 5 ADA. The owner also froze it and unfroze it again
- The README reads its balance, period spend and every transaction back from the chain
- Cardanoscan: [co-signed 40 ADA 4dece417](https://preprod.cardanoscan.io/transaction/4dece4171bd836d8dc8cef9e9f4073c880d6f9df316ff88106f113adb3dafcce), [freeze 50ad6275](https://preprod.cardanoscan.io/transaction/50ad6275ffea1b59cc15c5f3f6111aac1de1ff27c8deba46050905b9f97cc3cd), [unfreeze 7c7a1b53](https://preprod.cardanoscan.io/transaction/7c7a1b5326d887a545228391f7ec105c598ee2bd02936e7786e0198ab1e1bdc8)

---

# Five attacks refused on preprod
- Each attack was sent on purpose with the script-validity flag false. The validators failed it on preprod, and the ledger kept only the agent's collateral, about 1.57 ADA. The account lost nothing. The node gives no reason, so each reason in the README is the off-chain package's own check
- [60 ADA, over the 50 ADA cap](https://preprod.cardanoscan.io/transaction/86ac82ae1ad2a85c31535cbe3f891730564195a4caeb28fd4e97613f6d3d90b1)
- [Signed with another key](https://preprod.cardanoscan.io/transaction/46a33521ac3e45e6ec10fe50fc233a8405239b79427bc56d13b7e603b007e0a4)
- [Replayed nonce](https://preprod.cardanoscan.io/transaction/167a378a850f97f1114ef4168b7951597a1ed0ca9eef0c2e9db11a8ad323419f)
- [Payee changed after signing](https://preprod.cardanoscan.io/transaction/54244313067270e0ebe695a77fd4e8bef9b30304d2437567b8bdc26ac3b077c0)
- [Signed for a different account](https://preprod.cardanoscan.io/transaction/691b25c7c432c5a76efac10ff4cc03e8d51b8737b1f95a0a14e509bf9d7a8566)

---

# The refusals in the read-only live view
- Each refusal links to its Cardanoscan transaction. Nothing can be signed in this view
![Agent activity in the read-only preprod view, five refused attacks](pitch/live-refusals.png)

---

# Tested
- 77 Aiken, 121 off-chain (one on a devnet), 37 agent and 86 dashboard tests, 4 browser smoke tests and 3 devnet scripts that CI runs
- Six kinds of attack each have a test that expects a refusal: forged signature, replay, swapped payee, over the cap, wrong account and a frozen account
- The seven attack invoices from the model run, which mix these with an expired, an injected and an uncosigned invoice, each have a negative test on the real validators
- Double satisfaction is closed by per-invoice receipt datums
- Not yet tested: fee drain. The fee cap is a ContractsLibrary script that we reuse unchanged

---

# Known limits
- Nonces rise strictly per supplier. Paying a later invoice first makes an earlier one unpayable: a denial, not a theft
- A supplier's key is its own to guard. A leaked key can invoice up to that supplier's caps until the owner zeroes them or freezes the account
- The owner key controls suppliers, caps and the freeze. Guard it like any treasury key
- A jailbroken agent can keep the small ADA that rides with a token invoice. The period limit bounds it
- ContractsLibrary is pre-release and not audited, and neither is `invoice_mandate`. Versions are pinned

---

# Ask and roadmap
- Ask of IOG, Intersect and Catalyst: a grant for an independent audit of `invoice_mandate` and a mainnet launch
- Ask of everyone: introductions to suppliers and businesses willing to pilot it on preprod
- Milestone 1: a fee-drain test, then an independent audit with every finding fixed
- Milestone 2: a pilot on preprod with a real supplier's own key and a real accounts-payable inbox
- Milestone 3: mainnet with stablecoin invoices (USDM, USDA, iUSD)
- Milestone 4: a supplier portal, accounting exports and Masumi agents as payees
Team: AgentSpend Labs is Aurelio Amoroso, working solo
[github.com/Aureliolo/agentspend](https://github.com/Aureliolo/agentspend) and the [hosted demo](https://aureliolo.github.io/agentspend/)
