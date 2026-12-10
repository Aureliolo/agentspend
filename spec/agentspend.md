# AgentSpend protocol

## Overview

A business gives an AI agent a spending account. The agent can pay only
invoices that an approved supplier signed, only up to the limits the owner set,
and only while the account is not frozen. The chain enforces every limit. A
compromised agent, a jailbroken model or a stolen agent key cannot pay more,
pay someone else, or pay the same invoice twice.

The account is a [contracts-library](https://github.com/input-output-hk/contracts-library)
**smart wallet**. Every payout runs the wallet's delegated withdraw-0 scripts:

- `invoice_mandate`, this project's validator: invoice signature, payee,
  amount, due date, replay protection, owner co-signature above a threshold,
  and the freeze flag.
- `lovelace_spending_period_limit` (library): ADA cap per period, for
  example per day.
- `fee_cap` (library): caps the transaction fee the wallet pays.
- `asset_allow_list` (library): only the assets the owner allows can leave.

## Actors

| Actor    | Role |
|----------|------|
| Owner    | The business. Admin of the wallet (creates, reconfigures, closes it). Manages the supplier list. Co-signs large invoices. Controls the freeze. |
| Agent    | An AI agent with its own key. A wallet member: it signs payouts. It holds no other power. |
| Supplier | Issues invoices and signs them with its Ed25519 key. Receives payment. |

## Assets

- **Wallet NFT**: identifies the account (smart wallet one-shot mint).
- **Funds**: lovelace and any allowed native token (for example a stablecoin).
- **Settings NFT**: identifies the Settings instance that holds the freeze
  flag (`pause_protocol`), the same instance type the scaffold used.

## Invoice

An invoice is the following record, serialised as Plutus data (CBOR). The
supplier signs the CBOR bytes with Ed25519.

| Field      | Type | Meaning |
|------------|------|---------|
| `account`  | `ByteArray` | The wallet NFT asset name. Binds the invoice to one account. |
| `supplier` | `VerificationKey` | The supplier's Ed25519 public key (32 bytes). |
| `nonce`    | `Int` | Strictly greater than the last nonce paid for this supplier. |
| `payee`    | `Address` | Where the money goes. |
| `policy`   | `PolicyId` | Asset policy, empty for ADA. |
| `asset`    | `AssetName` | Asset name, empty for ADA. |
| `amount`   | `Int` | Positive amount of that asset. |
| `due`      | `POSIXTime` | Last moment the invoice may be paid (ms). |
| `reference`| `ByteArray` | Hash of the human invoice (PDF, JSON). Not checked on-chain. |

## `invoice_mandate` (withdraw-0 spender script)

Parameters: the wallet payment credential, the wallet NFT asset name, the
owner key hash, the Settings policy id and Settings asset name.

State (its `Data` in the wallet datum `spenders` map):

```
MandateState {
  suppliers: Pairs<VerificationKey, SupplierTerms>,
  cosign_above: Int,          // invoices above this need the owner's signature
  ada_per_output: Int,        // lovelace allowed to leave with each token payout (min-UTxO)
}
SupplierTerms {
  max_per_invoice: Int,       // in the invoice's own asset units
  last_nonce: Int,
}
```

Redeemer (of the withdrawal):

- `Pay { invoices: List<SignedInvoice> }`, where `SignedInvoice = { invoice, signature }`.
- `Manage`: the owner edits the state without moving funds.

Rules for `Pay`. All must hold:

1. The Settings reference input carries the Settings NFT and
   `pause_protocol == False`.
2. Each invoice's `supplier` is in `suppliers`, and `signature` is a valid
   Ed25519 signature of the invoice CBOR by that key.
3. Each invoice's `account` equals the wallet NFT asset name.
4. Per supplier, the invoices' nonces are strictly increasing and the first is
   greater than `last_nonce`. The new state's `last_nonce` is the highest
   nonce paid. No invoice can be paid twice.
5. The transaction's validity upper bound is finite and `<= due` for every invoice.
   `Pay` carries at least one invoice, and an ADA invoice has an empty policy
   and an empty asset name.
6. `amount <= max_per_invoice` for each invoice.
7. If any `amount > cosign_above`, the owner signs the transaction.
   (`cosign_above` compares raw amounts. A per-asset threshold is future work.)
8. Payment: each invoice is paid by outputs to `payee` that carry the inline
   datum `Receipt { account, supplier, nonce }` of that invoice, and those
   outputs together hold at least `amount` of the invoice's asset. The tag is
   unique per invoice, so an output cannot satisfy two invoices, nor another
   script in the same transaction (double satisfaction). The receipt also
   gives the supplier an on-chain proof of payment.
9. Outflow: the wallet's net outflow (NFT-bearing wallet input minus the
   continuation), per non-ADA asset, is at most the sum of the invoices in that
   asset. Net lovelace outflow is at most the ADA invoices' sum plus
   `ada_per_output` per token invoice plus the transaction fee.
   Nothing beyond the invoices can leave.
10. The continuation's state equals the input state with only the
    `last_nonce` values advanced.

Rules for `Manage`: the owner signs, the wallet's value does not decrease,
and the new state is well formed (positive per-invoice caps, non-negative
threshold, nonces and ADA allowance, unique 32-byte supplier keys). `Manage`
does not read the freeze flag, so the owner can still edit while frozen.
`last_nonce` of a supplier that stays in the list must not decrease, so
removing and re-adding a supplier in one step cannot reopen old invoices.

`publish`: registration validates the initial state the same way
(`library withdrawal.reference_publish`).

## Transactions

| Action | Who signs | Scripts run |
|--------|-----------|-------------|
| Open account | Owner | wallet `Mint`, publish of every spender script |
| Fund | Anyone | wallet `Deposit` |
| Pay invoices | Agent (plus owner above threshold) | wallet `Spend`, all spender scripts, Settings as reference input |
| Edit suppliers and thresholds | Owner (as member) | wallet `Spend` with no payout, `invoice_mandate` `Manage` |
| Freeze, unfreeze | Owner | Settings update of `pause_protocol` |
| Change caps or allowed assets | Owner | wallet `UpdatePermissions` (swap script instances) |
| Revoke the agent | Owner | update the wallet's members settings |
| Close | Owner | wallet `Close` |

## Invariants

- No value leaves the account except to pay supplier-signed, unexpired,
  unpaid invoices for this account, within every cap, while unfrozen.
- An invoice pays at most once.
- An invoice for another account is useless here.
- The agent alone cannot change suppliers, caps or the freeze.
- The owner keeps the library's admin escape hatch (`Close`).

## Threat model

Trusted: the owner, the Settings instance, the library scripts. Untrusted: the
agent, its model, its host, suppliers (a supplier can only invoice up to its
cap) and anyone building transactions. Known limits: a supplier key leak lets
the attacker invoice up to that supplier's cap and the period cap, until the
owner removes the supplier or freezes the account.

## Encoding

The signed message is the Plutus builtin `serialise_data` of the `Invoice`
(constructor 0 with the nine fields in table order, `Address` in the standard
ledger encoding). Off-chain code must reproduce those bytes exactly, including
the indefinite-length list that wraps a non-empty constructor's fields.
`Receipt` is constructor 0 with `account`, `supplier`, `nonce`.
`MandateState` is constructor 0 with a map of supplier key to
`SupplierTerms` (constructor 0: `max_per_invoice`, `last_nonce`), then
`cosign_above` and `ada_per_output`. The redeemer is `Pay` (constructor 0, one
list of `SignedInvoice` constructor 0: invoice, signature) or `Manage`
(constructor 1, no fields).

## Cost

`Pay` checks each invoice against every receipt output, so its cost grows
quadratically with the number of invoices in one transaction. Keep batches
small and split larger ones across transactions.
