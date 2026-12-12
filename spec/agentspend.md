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
  flag (`pause_protocol`).

## Invoice

An invoice is the following record, serialised as Plutus data (CBOR). The
supplier signs the CBOR bytes with Ed25519.

| Field      | Type | Meaning |
|------------|------|---------|
| `account`  | `ByteArray` | The wallet NFT unit: the wallet policy id followed by the asset name. The policy is one-shot, so the unit is unique per wallet. Binds the invoice to one account. |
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
  ada_per_output: Int,        // lovelace allowed to leave with each token payout (min-UTxO)
  period_ms: Int,             // length of one spending period, in ms
}
SupplierTerms {
  policy: PolicyId,           // the one asset this supplier invoices in (empty for ADA)
  asset: AssetName,
  max_per_invoice: Int,       // all amounts below are in that asset's units
  cosign_above: Int,          // an invoice above this needs the owner's signature
  max_per_period: Int,        // most that may be paid to this supplier per period
  period: Int,                // index of the period spent_in_period counts
  spent_in_period: Int,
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
3. Each invoice's `account` equals the wallet NFT unit: the policy id of the
   wallet's script credential followed by the wallet NFT asset name.
4. Per supplier, the invoices' nonces are strictly increasing and the first is
   greater than `last_nonce`. The new state's `last_nonce` is the highest
   nonce paid. No invoice can be paid twice.
5. The transaction's validity upper bound is finite and `<= due` for every invoice.
   `Pay` carries at least one invoice, and an ADA invoice has an empty policy
   and an empty asset name.
6. Each invoice names the supplier's own asset (`policy` and `asset` equal the
   supplier's terms), and `amount <= max_per_invoice`. An invoice in another
   asset is refused.
7. If an invoice's `amount > cosign_above` of its supplier, the owner signs the
   transaction.
7a. Both validity bounds are finite and lie inside one period. The period index
   is `lower / period_ms` and the period is `[index * period_ms, (index + 1) *
   period_ms)`, as in the library's `lovelace_spending_period_limit`. For each
   supplier, the amount already spent counts from `spent_in_period` if its
   `period` is the current index, and from 0 if it is an earlier one. A stored
   period ahead of the current one is refused. The spent amount plus the
   invoices paid now is at most `max_per_period`.
8. Payment: each invoice is paid by outputs to `payee` that carry the inline
   datum `Receipt { account, supplier, nonce }` of that invoice, and those
   outputs together hold at least `amount` of the invoice's asset. The tag is
   unique per invoice, so an output cannot satisfy two invoices, nor another
   script in the same transaction (double satisfaction). The receipt also
   gives the supplier a record of payment, not proof on its own: nothing stops
   another output in the same transaction from carrying a receipt-shaped datum.
   A supplier confirms payment by checking that its invoice is in the Pay
   redeemer of a transaction that spent from the account, and that the outputs
   to its payee hold the full amount.
9. Outflow: the wallet's net outflow (NFT-bearing wallet input minus the
   continuation), per non-ADA asset, is at most the sum of the invoices in that
   asset. Net lovelace outflow is at most the ADA invoices' sum plus
   `ada_per_output` per token invoice plus the transaction fee.
   Nothing beyond the invoices can leave.
10. The continuation's state equals the input state with only the paid
    suppliers' `last_nonce`, `period` and `spent_in_period` changed. `period`
    becomes the current index and `spent_in_period` the new total.

Rules for `Manage`: the owner signs, the wallet's value does not decrease,
and the new state is well formed (non-negative caps, thresholds, nonces and
ADA allowance, a positive period length, unique 32-byte supplier keys, an
asset name only with a policy). `Manage` does not read the freeze
flag, so the owner can still edit while frozen. Every supplier of the old state
stays in the new state with a `last_nonce` that is not lower, so `Manage`
cannot reopen an old invoice. Replacing the mandate through `UpdatePermissions`
does not carry that rule, see below. To remove a supplier, set its three caps to 0.
The owner is the wallet's admin, so only the owner could replace the mandate
outright, through the library's `UpdatePermissions`. One `UpdatePermissions`
cannot rewrite the kept mandate's data (the library's
`withdrawals_kept_unchanged` refuses it), so the owner needs two transactions:
remove the mandate, then register it again with new data. Between the two the
account has no mandate, and the agent could pay anyone, limited only by the
period, fee and asset caps. Registering again runs the `publish` rules above, but
not the "nonce not lower" rule. A replacement that restarts the nonces would
make unexpired paid invoices payable again. The off-chain library never does
that: every call that re-registers a supplier carries its counters forward.

`publish`: registration validates the initial state the same way
(`library withdrawal.reference_publish`).

## Transactions

| Action | Who signs | Scripts run |
|--------|-----------|-------------|
| Deploy scripts | Owner | none: puts each applied script in a reference UTxO |
| Open account | Owner | wallet `Mint`, publish of every spender script |
| Fund | Anyone | wallet `Deposit` |
| Pay invoices | Agent (plus owner above threshold) | wallet `Spend`, all spender scripts, Settings as reference input |
| Edit suppliers and thresholds | Owner (as member) | wallet `Spend` with no payout, `invoice_mandate` `Manage` |
| Freeze, unfreeze | Owner | Settings update of `pause_protocol` |
| Change caps or allowed assets | Owner | wallet `UpdatePermissions` (swap script instances) |
| Revoke the agent | Owner | update the wallet's members settings |
| Close | Owner | wallet `Close` |

## Script deployment

The wallet and its four spender scripts are about 18 KB together, and a
transaction may not exceed 16,384 bytes. So no transaction carries a script.
`deploy` writes each applied script into the reference script of its own
output, once, in as few transactions as fit. Opening an account does this
before the mint, since the scripts depend on the wallet's seed. The account
file records the reference UTxO of each script, and every later transaction
(open, fund, pay, edit) names them as reference scripts. `deploy <name>`
repeats the step for any script whose UTxO is gone.

The reference UTxOs sit at the address of an always-failing script, so nobody
can spend them and the reference scripts cannot be taken away. The ada they
hold stays locked for good. Each output must carry the ledger's min-UTxO, which
is 4,310 lovelace per byte of the output, script included, plus a fixed 160
bytes of overhead per output. 4,310 is the preprod and mainnet value, so the same
sum locks there. That is about 4.3 ADA per KB, so opening an account locks about
87.6 ADA over its five outputs, and more as the allowed-asset list grows. A reference script is public
data, so this gives away nothing. The account's mint seed is a UTxO of its
own, made just before the deploy transactions so that they never spend it.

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
the attacker invoice, in that supplier's one asset, up to its per-invoice cap
and its per-period cap (the owner co-signs above its threshold), until the
owner zeroes its caps or freezes the account. The library's lovelace period
limit still bounds total ADA outflow. Nonces rise strictly per supplier, so if
a later invoice is paid first, every earlier invoice of that supplier becomes
unpayable. That is a denial, not a theft: the supplier signs a new one. The
owner key sets suppliers, caps and the freeze, and the contracts library is
pre-release and not audited, as is `invoice_mandate`. The off-chain history
lists a receipt only when the transaction's Pay redeemer holds the same
invoice (account, supplier, nonce, payee, asset and amount, with the outputs
to the payee together holding at least the amount, as the validator allows).
A receipt-shaped output without a matching Pay is dropped from the list, not
shown as unverified. Suppliers still check the Pay redeemer themselves.

## Encoding

The signed message is the Plutus builtin `serialise_data` of the `Invoice`
(constructor 0 with the nine fields in table order, `Address` in the standard
ledger encoding). Off-chain code must reproduce those bytes exactly, including
the indefinite-length list that wraps a non-empty constructor's fields.
`Receipt` is constructor 0 with `account`, `supplier`, `nonce`.
`MandateState` is constructor 0 with a map of supplier key to
`SupplierTerms` (constructor 0: `policy`, `asset`, `max_per_invoice`,
`cosign_above`, `max_per_period`, `period`, `spent_in_period`, `last_nonce`), then
`ada_per_output` and `period_ms`. `account` is the wallet policy id bytes
followed by the asset name bytes in one byte string. The golden vectors for all of these are in `spec/invoice-vectors.json`. The off-chain and on-chain tests both check them byte for byte. The redeemer is `Pay` (constructor 0, one
list of `SignedInvoice` constructor 0: invoice, signature) or `Manage`
(constructor 1, no fields).

## Cost

`Pay` checks each invoice against every receipt output, so its cost grows
quadratically with the number of invoices in one transaction. Keep batches
small and split larger ones across transactions.
