//// Regression tests for the review findings: the wallet binding, supplier
//// removal, per-supplier assets and the per-period token cap.

use agentspend/fixtures.{
  ada_invoice, ada_per_output, ada_terms, base_state, fee, mock_sign,
  mock_verify, owner, pay_tx, start_value, supplier_a, supplier_b, token_invoice,
  token_name, token_policy, valid_from, wallet, with_continuation_state,
  with_continuation_value,
}
use agentspend/logic.{Wallet}
use agentspend/types.{Invoice, MandateState, SignedInvoice, SupplierTerms}
use aiken/collection/list
use aiken/interval
use cardano/address.{Script}
use cardano/assets.{Assets, add, from_lovelace, merge, negate}
use cardano/transaction.{InlineDatum, Input, NoDatum, Output, Transaction}
use contracts_library/smart_wallet/types as wallet_types
use helpers.{
  mock_output_reference, test_settings_policy, test_settings_token_name,
}

const other_wallet = #"a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"

const other_mandate =
  #"b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1"

const gold_policy = #"77777777777777777777777777777777777777777777777777777777"

fn pay_as(tx: Transaction, w: Wallet, invoices: List<SignedInvoice>) -> Bool {
  logic.pay(
    tx,
    w,
    test_settings_policy,
    test_settings_token_name,
    invoices,
    mock_verify,
  )
}

fn other_output(value: Assets, state: MandateState) -> Output {
  let state_data: Data = state
  let datum: Data = wallet_types.WalletDatum {
    spenders: [Pair(other_mandate, state_data)],
    depositors: [],
  }
  Output {
    address: address.from_script(other_wallet),
    value,
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn other_start() -> Assets {
  from_lovelace(1_000_000_000) |> add(other_wallet, fixtures.account, 1)
}

// Two wallets that share the NFT asset name. The invoice binds to the policy
// id as well, so the second wallet refuses it.
test wallet_binding_stops_cross_wallet_double_satisfaction() {
  let invoice = mock_sign(ada_invoice(supplier_a, 11, 1_000_000))
  let base = pay_tx([invoice], base_state())
  let next = fixtures.advanced(base_state(), [invoice])
  let tx = Transaction {
    ..base,
    inputs: list.concat(
      base.inputs,
      [
        Input {
          output_reference: mock_output_reference(1),
          output: other_output(other_start(), base_state()),
        },
      ],
    ),
    outputs: list.concat(
      base.outputs,
      [
        other_output(
          merge(other_start(), negate(from_lovelace(1_000_000))),
          next,
        ),
        Output {
          address: address.from_verification_key(
            #"99999999999999999999999999999999999999999999999999999999",
          ),
          value: from_lovelace(1_000_000),
          datum: NoDatum,
          reference_script: None,
        },
      ],
    ),
  }
  let wallet_b = Wallet {
    credential: Script(other_wallet),
    token_name: fixtures.account,
    own_hash: other_mandate,
    owner,
  }
  and {
    pay_as(tx, wallet(), [invoice]),
    !pay_as(tx, wallet_b, [invoice]),
  }
}

fn manage_from(current: MandateState, next: MandateState) -> Transaction {
  Transaction { ..pay_tx([], current), extra_signatories: [owner] }
    |> with_continuation_value(start_value())
    |> with_continuation_state(next)
}

// A supplier entry is never removed, so its nonce floor cannot be reset.
test manage_cannot_remove_a_supplier() {
  let removed = MandateState {
    ..base_state(),
    suppliers: list.filter(
      base_state().suppliers,
      fn(Pair(key, _)) { key != supplier_a },
    ),
  }
  !logic.manage(manage_from(base_state(), removed), wallet())
}

fn gold_invoice(supplier: ByteArray, nonce: Int, amount: Int) -> Invoice {
  Invoice {
    ..ada_invoice(supplier, nonce, amount),
    policy: gold_policy,
    asset: "GOLD",
  }
}

// supplier_b is a USD supplier: an invoice in any other asset is refused.
test supplier_cannot_invoice_another_asset() {
  let invoice = mock_sign(gold_invoice(supplier_b, 1, 100_000))
  let rich = Input {
    output_reference: mock_output_reference(0),
    output: fixtures.wallet_output(
      add(start_value(), gold_policy, "GOLD", 100_000),
      base_state(),
    ),
  }
  let tx = Transaction { ..pay_tx([invoice], base_state()), inputs: [rich] }
    |> with_continuation_value(
        merge(
          add(start_value(), gold_policy, "GOLD", 100_000),
          negate(
            add(
              from_lovelace(fee + ada_per_output),
              gold_policy,
              "GOLD",
              100_000,
            ),
          ),
        ),
      )
  let ada_for_token_supplier = mock_sign(ada_invoice(supplier_b, 1, 100_000))
  and {
    !pay_as(tx, wallet(), [invoice]),
    !pay_as(
      pay_tx([ada_for_token_supplier], base_state()),
      wallet(),
      [ada_for_token_supplier],
    ),
  }
}

fn signed_tokens(from: Int, to: Int) -> List<SignedInvoice> {
  list.map(
    list.range(from, to),
    fn(n) { mock_sign(token_invoice(supplier_b, n, 100_000)) },
  )
}

fn with_owner(tx: Transaction) -> Transaction {
  Transaction { ..tx, extra_signatories: [fixtures.agent, owner] }
}

// The supplier's period cap (300_000) allows three cap-sized invoices.
test period_cap_allows_invoices_up_to_the_cap() {
  let invoices = signed_tokens(1, 3)
  let tx = with_owner(pay_tx(invoices, base_state()))
  pay_as(tx, wallet(), invoices)
}

test period_cap_stops_a_token_drain() {
  let invoices = signed_tokens(1, 10)
  let tx = pay_tx(invoices, base_state())
    |> with_owner
    |> with_continuation_value(
        merge(
          start_value(),
          negate(
            add(
              from_lovelace(fee + 10 * ada_per_output),
              token_policy,
              token_name,
              1_000_000,
            ),
          ),
        ),
      )
  !pay_as(tx, wallet(), invoices)
}

fn spent_state(spent: Int) -> MandateState {
  MandateState {
    ..base_state(),
    suppliers: [
      Pair(supplier_a, ada_terms(fixtures.cap_a, 10)),
      Pair(
        supplier_b,
        SupplierTerms {
          ..fixtures.token_terms(100_000, 0),
          spent_in_period: spent,
        },
      ),
    ],
  }
}

fn late_invoice() -> SignedInvoice {
  mock_sign(Invoice { ..token_invoice(supplier_b, 1, 500), due: 30_000_000 })
}

test period_spend_carries_inside_a_period() {
  let invoice = late_invoice()
  let tx = pay_tx([invoice], spent_state(299_500))
  pay_as(tx, wallet(), [invoice])
}

test fail_period_cap_reached() fail {
  let tight = mock_sign(Invoice { ..late_invoice().invoice, amount: 501 })
  pay_as(pay_tx([tight], spent_state(299_500)), wallet(), [tight])
}

test period_spend_resets_in_a_new_period() {
  let invoice = late_invoice()
  let expected = MandateState {
    ..base_state(),
    suppliers: [
      Pair(supplier_a, ada_terms(fixtures.cap_a, 10)),
      Pair(
        supplier_b,
        SupplierTerms {
          ..fixtures.token_terms(100_000, 1),
          period: 1,
          spent_in_period: 500,
        },
      ),
    ],
  }
  let tx = Transaction {
    ..pay_tx([invoice], spent_state(300_000)),
    validity_range: interval.between(
      fixtures.period_ms + valid_from,
      fixtures.period_ms + fixtures.valid_until,
    ),
  }
    |> with_continuation_state(expected)
  pay_as(tx, wallet(), [invoice])
}

test fail_validity_range_spans_two_periods() fail {
  let invoice = late_invoice()
  let tx = Transaction {
    ..pay_tx([invoice], base_state()),
    validity_range: interval.between(
      fixtures.period_ms - 1_000,
      fixtures.period_ms + 1_000,
    ),
  }
  pay_as(tx, wallet(), [invoice])
}

test fail_validity_range_has_no_lower_bound() fail {
  let invoice = late_invoice()
  let tx = Transaction {
    ..pay_tx([invoice], base_state()),
    validity_range: interval.before(fixtures.valid_until),
  }
  pay_as(tx, wallet(), [invoice])
}

test fail_stored_period_is_ahead() fail {
  let invoice = mock_sign(token_invoice(supplier_b, 1, 500))
  let ahead = MandateState {
    ..base_state(),
    suppliers: [
      Pair(supplier_a, ada_terms(fixtures.cap_a, 10)),
      Pair(
        supplier_b,
        SupplierTerms { ..fixtures.token_terms(100_000, 0), period: 5 },
      ),
    ],
  }
  pay_as(pay_tx([invoice], ahead), wallet(), [invoice])
}
