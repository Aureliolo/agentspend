use agentspend/fixtures.{
  ada_invoice, advanced, agent, base_state, cap_a, cosign_above, due, mock_sign,
  mock_verify, owner, pay_tx, supplier_a, supplier_b, token_name, token_policy,
  valid_tx, wallet, with_continuation_state, with_continuation_value,
}
use agentspend/logic
use agentspend/types.{MandateState, SignedInvoice, SupplierTerms}
use aiken/collection/list
use aiken/fuzz
use aiken/interval
use cardano/address
use cardano/assets.{add, from_lovelace, merge, negate}
use cardano/transaction.{InlineDatum, Output, Transaction}
use helpers.{
  mock_settings_input, test_settings_policy, test_settings_token_name,
  with_settings,
}

fn run(tx: Transaction, invoices: List<SignedInvoice>) -> Bool {
  logic.pay(
    tx,
    wallet(),
    test_settings_policy,
    test_settings_token_name,
    invoices,
    mock_verify,
  )
}

fn run_one(tx: Transaction, invoice: SignedInvoice) -> Bool {
  run(tx, [invoice])
}

fn pay_one(invoice: SignedInvoice, state: MandateState) -> Transaction {
  pay_tx([invoice], state)
}

fn with_last_nonce(
  state: MandateState,
  key: ByteArray,
  nonce: Int,
) -> MandateState {
  MandateState {
    ..state,
    suppliers: list.map(
      state.suppliers,
      fn(Pair(k, terms)) {
        if k == key {
          Pair(k, SupplierTerms { ..terms, last_nonce: nonce })
        } else {
          Pair(k, terms)
        }
      },
    ),
  }
}

// ----------------------------------------------------------- happy paths

test pays_ada_and_token_invoices() {
  run(valid_tx(), fixtures.default_invoices())
}

test pays_above_threshold_with_owner_cosign() {
  let invoice = mock_sign(ada_invoice(supplier_a, 11, cosign_above + 1))
  let tx = pay_one(invoice, base_state())
  run_one(Transaction { ..tx, extra_signatories: [agent, owner] }, invoice)
}

test pays_two_invoices_of_one_supplier_in_order() {
  let invoices = [
    mock_sign(ada_invoice(supplier_a, 11, 1_000)),
    mock_sign(ada_invoice(supplier_a, 12, 2_000)),
  ]
  run(pay_tx(invoices, base_state()), invoices)
}

test manage_with_owner_edits_state() {
  let next = MandateState { ..base_state(), ada_per_output: 7 }
  let tx = Transaction { ..valid_tx(), extra_signatories: [owner] }
    |> with_continuation_value(fixtures.start_value())
    |> with_continuation_state(next)
  logic.manage(tx, wallet())
}

// ---------------------------------------------------- pay rejection paths

test fail_unknown_supplier() fail {
  let invoice = mock_sign(
    ada_invoice(
      #"0909090909090909090909090909090909090909090909090909090909090909",
      1,
      1_000,
    ),
  )
  run_one(pay_one(invoice, base_state()), invoice)
}

test fail_forged_signature() fail {
  let invoice = SignedInvoice {
    ..mock_sign(ada_invoice(supplier_a, 11, 1_000)),
    signature: "forged",
  }
  run_one(pay_one(invoice, base_state()), invoice)
}

test fail_signature_over_a_different_invoice() fail {
  let signed = mock_sign(ada_invoice(supplier_a, 11, 1_000))
  let tampered = SignedInvoice {
    ..signed,
    invoice: ada_invoice(supplier_a, 11, 2_000),
  }
  run_one(pay_one(tampered, base_state()), tampered)
}

test fail_wrong_account() fail {
  let invoice = mock_sign(
    types.Invoice { ..ada_invoice(supplier_a, 11, 1_000), account: "other" },
  )
  run_one(pay_one(invoice, base_state()), invoice)
}

test fail_replayed_nonce() fail {
  let invoice = mock_sign(ada_invoice(supplier_a, 9, 1_000))
  run_one(pay_one(invoice, base_state()), invoice)
}

test fail_equal_nonce() fail {
  let invoice = mock_sign(ada_invoice(supplier_a, 10, 1_000))
  run_one(pay_one(invoice, base_state()), invoice)
}

test fail_same_nonce_twice_in_one_transaction() fail {
  let invoice = mock_sign(ada_invoice(supplier_a, 11, 1_000))
  run(pay_tx([invoice, invoice], base_state()), [invoice, invoice])
}

test fail_nonces_descending_in_one_transaction() fail {
  let invoices = [
    mock_sign(ada_invoice(supplier_a, 12, 1_000)),
    mock_sign(ada_invoice(supplier_a, 11, 1_000)),
  ]
  run(pay_tx(invoices, base_state()), invoices)
}

test fail_expired_invoice() fail {
  let invoice = mock_sign(ada_invoice(supplier_a, 11, 1_000))
  let tx = Transaction {
    ..pay_one(invoice, base_state()),
    validity_range: interval.between(fixtures.valid_from, due + 1),
  }
  run_one(tx, invoice)
}

test fail_unbounded_validity() fail {
  let invoice = mock_sign(ada_invoice(supplier_a, 11, 1_000))
  let tx = Transaction {
    ..pay_one(invoice, base_state()),
    validity_range: interval.after(0),
  }
  run_one(tx, invoice)
}

test fail_over_the_per_invoice_cap() fail {
  let invoice = mock_sign(ada_invoice(supplier_a, 11, cap_a + 1))
  let tx = pay_one(invoice, base_state())
  run_one(Transaction { ..tx, extra_signatories: [agent, owner] }, invoice)
}

test fail_missing_owner_cosign() fail {
  let invoice = mock_sign(ada_invoice(supplier_a, 11, cosign_above + 1))
  run_one(pay_one(invoice, base_state()), invoice)
}

test fail_frozen() fail {
  run(with_settings(valid_tx(), True), fixtures.default_invoices())
}

test fail_settings_reference_missing() fail {
  run(
    Transaction { ..valid_tx(), reference_inputs: [] },
    fixtures.default_invoices(),
  )
}

test fail_fake_settings_token() fail {
  let genuine = mock_settings_input(False)
  let fake = Output {
    ..genuine.output,
    value: from_lovelace(2_000_000)
      |> add(
          #"12121212121212121212121212121212121212121212121212121212",
          test_settings_token_name,
          1,
        ),
  }
  let tx = Transaction {
    ..valid_tx(),
    reference_inputs: [transaction.Input { ..genuine, output: fake }],
  }
  run(tx, fixtures.default_invoices())
}

test fail_underpayment() fail {
  let invoice = mock_sign(ada_invoice(supplier_a, 11, 1_000_000))
  let paid = fixtures.paying_output(invoice.invoice)
  let short = Output { ..paid, value: from_lovelace(999_999) }
  let tx = pay_one(invoice, base_state())
  let tx = Transaction { ..tx, outputs: [short, ..list.drop(tx.outputs, 1)] }
  run_one(tx, invoice)
}

test fail_one_output_pays_two_invoices() fail {
  let invoices = [
    mock_sign(ada_invoice(supplier_a, 11, 1_000_000)),
    mock_sign(ada_invoice(supplier_a, 12, 1_000_000)),
  ]
  let tx = pay_tx(invoices, base_state())
  let doubled = Output {
    ..fixtures.paying_output(ada_invoice(supplier_a, 11, 1_000_000)),
    value: from_lovelace(2_000_000),
  }
  let tx = Transaction { ..tx, outputs: [doubled, ..list.drop(tx.outputs, 2)] }
    |> with_continuation_value(
        merge(
          fixtures.start_value(),
          negate(from_lovelace(2_000_000 + fixtures.fee)),
        ),
      )
  run(tx, invoices)
}

test fail_untagged_payment_output() fail {
  let invoice = mock_sign(ada_invoice(supplier_a, 11, 1_000_000))
  let tx = pay_one(invoice, base_state())
  let paid = fixtures.paying_output(invoice.invoice)
  run_one(
    Transaction {
      ..tx,
      outputs: [
        Output { ..paid, datum: InlineDatum(0) },
        ..list.drop(tx.outputs, 1)
      ],
    },
    invoice,
  )
}

test fail_payment_to_another_address() fail {
  let invoice = mock_sign(ada_invoice(supplier_a, 11, 1_000_000))
  let tx = pay_one(invoice, base_state())
  let paid = fixtures.paying_output(invoice.invoice)
  run_one(
    Transaction {
      ..tx,
      outputs: [
        Output {
          ..paid,
          address: address.from_verification_key(
            #"01010101010101010101010101010101010101010101010101010101",
          ),
        },
        ..list.drop(tx.outputs, 1)
      ],
    },
    invoice,
  )
}

test fail_extra_lovelace_leaves_the_wallet() fail {
  let tx = valid_tx()
  let leak = from_lovelace(1)
  run(
    with_continuation_value(tx, merge(last_value(tx), negate(leak))),
    fixtures.default_invoices(),
  )
}

test fail_extra_token_leaves_the_wallet() fail {
  let tx = valid_tx()
  run(
    with_continuation_value(
      tx,
      merge(
        last_value(tx),
        negate(add(from_lovelace(0), token_policy, token_name, 1)),
      ),
    ),
    fixtures.default_invoices(),
  )
}

test fail_asset_outside_any_invoice_leaves_the_wallet() fail {
  let invoice = mock_sign(ada_invoice(supplier_a, 11, 1_000))
  let tx = pay_one(invoice, base_state())
  run_one(
    with_continuation_value(
      tx,
      merge(
        last_value(tx),
        negate(add(from_lovelace(0), token_policy, token_name, 5)),
      ),
    ),
    invoice,
  )
}

test fail_no_invoices() fail {
  run(pay_tx([], base_state()), [])
}

test fail_continuation_cap_raised() fail {
  let tx = with_continuation_state(
    valid_tx(),
    MandateState {
      ..advanced(base_state(), fixtures.default_invoices()),
      suppliers: [
        Pair(
          supplier_a,
          SupplierTerms {
            ..fixtures.ada_terms(999_999_999, 11),
            spent_in_period: 1_000_000,
          },
        ),
        Pair(
          supplier_b,
          SupplierTerms {
            ..fixtures.token_terms(100_000, 1),
            spent_in_period: 500,
          },
        ),
      ],
    },
  )
  run(tx, fixtures.default_invoices())
}

test fail_continuation_nonce_not_advanced() fail {
  run(
    with_continuation_state(valid_tx(), base_state()),
    fixtures.default_invoices(),
  )
}

test fail_continuation_supplier_added() fail {
  let advanced_state = advanced(base_state(), fixtures.default_invoices())
  let state = MandateState {
    ..advanced_state,
    suppliers: list.concat(
      advanced_state.suppliers,
      [
        Pair(
          #"3333333333333333333333333333333333333333333333333333333333333333",
          fixtures.ada_terms(1, 0),
        ),
      ],
    ),
  }
  run(with_continuation_state(valid_tx(), state), fixtures.default_invoices())
}

test fail_continuation_threshold_changed() fail {
  let state = MandateState {
    ..advanced(base_state(), fixtures.default_invoices()),
    ada_per_output: 999_999_999,
  }
  run(with_continuation_state(valid_tx(), state), fixtures.default_invoices())
}

fn last_value(tx: Transaction) -> assets.Assets {
  expect Some(output) = list.last(tx.outputs)
  output.value
}

// ---------------------------------------------------------------- manage

fn manage_tx(next: MandateState) -> Transaction {
  Transaction { ..valid_tx(), extra_signatories: [owner] }
    |> with_continuation_value(fixtures.start_value())
    |> with_continuation_state(next)
}

test fail_manage_without_owner() fail {
  logic.manage(
    Transaction { ..manage_tx(base_state()), extra_signatories: [agent] },
    wallet(),
  )
}

test fail_manage_lowers_a_nonce() fail {
  logic.manage(
    manage_tx(with_last_nonce(base_state(), supplier_a, 9)),
    wallet(),
  )
}

test manage_may_raise_a_nonce() {
  logic.manage(
    manage_tx(with_last_nonce(base_state(), supplier_a, 11)),
    wallet(),
  )
}

test manage_may_add_a_supplier() {
  let state = MandateState {
    ..base_state(),
    suppliers: list.concat(
      base_state().suppliers,
      [
        Pair(
          #"4444444444444444444444444444444444444444444444444444444444444444",
          fixtures.ada_terms(5, 0),
        ),
      ],
    ),
  }
  logic.manage(manage_tx(state), wallet())
}

test fail_manage_lowers_wallet_value() fail {
  logic.manage(
    with_continuation_value(
      manage_tx(base_state()),
      merge(fixtures.start_value(), negate(from_lovelace(1))),
    ),
    wallet(),
  )
}

test fail_manage_duplicate_suppliers() fail {
  let terms = fixtures.ada_terms(5, 0)
  logic.manage(
    manage_tx(
      MandateState {
        ..base_state(),
        suppliers: [Pair(supplier_a, terms), Pair(supplier_a, terms)],
      },
    ),
    wallet(),
  )
}

test manage_zero_caps_switch_a_supplier_off() {
  logic.manage(manage_tx(switched_off(base_state(), supplier_a)), wallet())
}

test fail_disabled_supplier_is_not_paid() fail {
  let state = switched_off(base_state(), supplier_a)
  let invoice = mock_sign(ada_invoice(supplier_a, 11, 1))
  run_one(pay_one(invoice, state), invoice)
}

fn switched_off(state: MandateState, key: ByteArray) -> MandateState {
  MandateState {
    ..state,
    suppliers: list.map(
      state.suppliers,
      fn(Pair(k, terms)) {
        if k == key {
          Pair(
            k,
            SupplierTerms {
              ..terms,
              max_per_invoice: 0,
              cosign_above: 0,
              max_per_period: 0,
            },
          )
        } else {
          Pair(k, terms)
        }
      },
    ),
  }
}

test fail_manage_removes_a_supplier() fail {
  logic.manage(manage_tx(without(base_state(), supplier_a)), wallet())
}

fn without(state: MandateState, key: ByteArray) -> MandateState {
  MandateState {
    ..state,
    suppliers: list.filter(state.suppliers, fn(Pair(k, _)) { k != key }),
  }
}

test fail_manage_short_supplier_key() fail {
  logic.manage(
    manage_tx(
      MandateState {
        ..base_state(),
        suppliers: [Pair(#"01", fixtures.ada_terms(5, 0))],
      },
    ),
    wallet(),
  )
}

test fail_manage_negative_threshold() fail {
  logic.manage(
    manage_tx(MandateState { ..base_state(), ada_per_output: -1 }),
    wallet(),
  )
}

// ------------------------------------------------------------ properties

/// Invariant: an invoice within every limit, unfrozen, pays.
test prop_valid_invoice_pays(
  (amount, step) via fuzz.tuple(
    fuzz.int_between(1, cap_a),
    fuzz.int_between(1, 1_000),
  ),
) {
  let invoice = mock_sign(ada_invoice(supplier_a, 10 + step, amount))
  let needs_owner = amount > cosign_above
  fuzz.label_when(needs_owner, @"owner cosigns", @"agent alone")
  let tx = pay_one(invoice, base_state())
  let signers = if needs_owner {
    [agent, owner]
  } else {
    [agent]
  }
  run_one(Transaction { ..tx, extra_signatories: signers }, invoice)
}

/// Invariant: no value leaves the wallet beyond the invoices.
test prop_nothing_extra_leaves(
  (leak, in_token) via fuzz.tuple(fuzz.int_between(1, 1_000_000), fuzz.bool()),
) {
  fuzz.label_when(in_token, @"token leak", @"lovelace leak")
  let tx = valid_tx()
  let taken = if in_token {
    add(from_lovelace(0), token_policy, token_name, leak)
  } else {
    from_lovelace(leak)
  }
  !run(
    with_continuation_value(tx, merge(last_value(tx), negate(taken))),
    fixtures.default_invoices(),
  )
}

/// Invariant: an invoice pays at most once.
test prop_invoice_pays_once(
  (last, nonce_seed) via fuzz.tuple(
    fuzz.int_between(1, 1_000),
    fuzz.int_between(0, 1_000),
  ),
) {
  let nonce = nonce_seed % ( last + 1 )
  fuzz.label_when(nonce == last, @"equal nonce", @"older nonce")
  let invoice = mock_sign(ada_invoice(supplier_a, nonce, 1_000))
  let state = with_last_nonce(base_state(), supplier_a, last)
  !run_one(pay_one(invoice, state), invoice)
}

fn other_account() -> Fuzzer<ByteArray> {
  fuzz.such_that(
    fuzz.bytearray_between(0, 40),
    fn(name) { name != fixtures.unit },
  )
}

/// Invariant: an invoice for another account is useless.
test prop_other_account_is_useless(other via other_account()) {
  let invoice = mock_sign(
    types.Invoice { ..ada_invoice(supplier_a, 11, 1_000), account: other },
  )
  !run_one(pay_one(invoice, base_state()), invoice)
}

/// Invariant: no value leaves while frozen, whatever the amount.
test prop_frozen_never_pays(amount via fuzz.int_between(1, cosign_above)) {
  let invoice = mock_sign(ada_invoice(supplier_a, 11, amount))
  !run_one(with_settings(pay_one(invoice, base_state()), True), invoice)
}

/// Invariant: only unexpired invoices are paid.
test prop_expired_never_pays(late via fuzz.int_between(1, 8_000_000)) {
  let invoice = mock_sign(ada_invoice(supplier_a, 11, 1_000))
  let tx = Transaction {
    ..pay_one(invoice, base_state()),
    validity_range: interval.between(fixtures.valid_from, due + late),
  }
  !run_one(tx, invoice)
}

/// Invariant: no invoice above its supplier's cap is paid.
test prop_over_cap_never_pays(excess via fuzz.int_between(1, 1_000_000_000)) {
  let invoice = mock_sign(ada_invoice(supplier_a, 11, cap_a + excess))
  let tx = Transaction {
    ..pay_one(invoice, base_state()),
    extra_signatories: [agent, owner],
  }
  !run_one(tx, invoice)
}

/// Invariant: the agent alone cannot change suppliers or caps, even while paying.
test prop_agent_cannot_retune_caps(
  (cap, threshold) via fuzz.tuple(
    fuzz.int_between(1, 1_000_000_000),
    fuzz.int_between(0, 1_000_000_000),
  ),
) {
  let honest = advanced(base_state(), fixtures.default_invoices())
  let retuned = MandateState {
    ..honest,
    suppliers: list.map(
      honest.suppliers,
      fn(Pair(key, terms)) {
        Pair(key, SupplierTerms { ..terms, max_per_invoice: cap })
      },
    ),
    ada_per_output: threshold,
  }
  fuzz.label_when(retuned == honest, @"no change", @"changed")
  run(with_continuation_state(valid_tx(), retuned), fixtures.default_invoices()) == (
    retuned == honest
  )
}

/// Invariant: the agent alone cannot edit the state without paying.
test prop_manage_needs_the_owner(cap via fuzz.int_between(1, 1_000_000_000)) {
  let next = MandateState { ..base_state(), ada_per_output: cap }
  let tx = Transaction { ..manage_tx(next), extra_signatories: [agent] }
  !logic.manage(tx, wallet())
}

/// Invariant: a supplier's nonce never goes down through Manage.
test prop_manage_never_lowers_a_nonce(drop via fuzz.int_between(1, 10)) {
  !logic.manage(
    manage_tx(with_last_nonce(base_state(), supplier_a, 10 - drop)),
    wallet(),
  )
}

// ------------------------------------------------------------ benchmarks

fn sample(size: Int) -> Fuzzer<Int> {
  fuzz.constant(size)
}

/// Cost of a payment with `count` invoices spread over two suppliers.
bench pay_scales_with_invoice_count(count via sample) {
  let a = list.map(
    list.range(1, count),
    fn(i) { mock_sign(ada_invoice(supplier_a, 10 + i, 1_000)) },
  )
  let state = MandateState {
    ..base_state(),
    suppliers: [Pair(supplier_a, fixtures.ada_terms(cap_a, 10))],
  }
  run(pay_tx(a, state), a)
}
