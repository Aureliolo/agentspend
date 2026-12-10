use agentspend/logic.{Wallet, receipt_tag}
use agentspend/types.{Invoice, MandateState, SignedInvoice, SupplierTerms}
use aiken/builtin.{serialise_data}
use aiken/collection/list
use aiken/crypto.{blake2b_256}
use aiken/interval
use aiken/primitive/bytearray
use cardano/address.{Address, Script}
use cardano/assets.{Assets, add, from_lovelace, merge, negate, zero}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/smart_wallet/types as wallet_types
use helpers.{mock_output_reference, mock_settings_input}

pub const account = "acct"

/// The wallet NFT unit the invoices bind to: wallet_hash then account.
pub const unit =
  #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa61636374"

pub const wallet_hash =
  #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

pub const mandate_hash =
  #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

pub const owner = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

pub const agent = #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

pub const payee_key =
  #"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"

/// The real Ed25519 key behind the signed vectors in the validator tests.
pub const supplier_a =
  #"497e29f210791fc46feadf11981e899da2c2e2b9b690f7b8a7e0ab1f113d9641"

pub const supplier_b =
  #"0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b"

pub const token_policy =
  #"ffffffffffffffffffffffffffffffffffffffffffffffffffffffff"

pub const token_name = "USD"

pub const fee = 200_000

pub const due = 1_000_000

pub const valid_from = 100_000

pub const valid_until = 900_000

pub const period_ms = 10_000_000

pub const cap_a = 5_000_000

pub const cosign_above = 2_000_000

pub const max_per_period_a = 20_000_000

pub const max_per_period_b = 300_000

pub const ada_per_output = 1_500_000

pub fn wallet() -> Wallet {
  Wallet {
    credential: Script(wallet_hash),
    token_name: account,
    own_hash: mandate_hash,
    owner,
  }
}

pub fn payee() -> Address {
  address.from_verification_key(payee_key)
}

pub fn start_value() -> Assets {
  from_lovelace(1_000_000_000)
    |> add(wallet_hash, account, 1)
    |> add(token_policy, token_name, 1_000_000)
}

/// ADA terms with the fixture caps, nothing spent yet.
pub fn ada_terms(max_per_invoice: Int, last_nonce: Int) -> SupplierTerms {
  SupplierTerms {
    policy: "",
    asset: "",
    max_per_invoice,
    cosign_above,
    max_per_period: max_per_period_a,
    period: 0,
    spent_in_period: 0,
    last_nonce,
  }
}

pub fn token_terms(max_per_invoice: Int, last_nonce: Int) -> SupplierTerms {
  SupplierTerms {
    policy: token_policy,
    asset: token_name,
    max_per_invoice,
    cosign_above: 50_000,
    max_per_period: max_per_period_b,
    period: 0,
    spent_in_period: 0,
    last_nonce,
  }
}

pub fn base_state() -> MandateState {
  MandateState {
    suppliers: [
      Pair(supplier_a, ada_terms(cap_a, 10)),
      Pair(supplier_b, token_terms(100_000, 0)),
    ],
    ada_per_output,
    period_ms,
  }
}

pub fn ada_invoice(supplier: ByteArray, nonce: Int, amount: Int) -> Invoice {
  Invoice {
    account: unit,
    supplier,
    nonce,
    payee: payee(),
    policy: "",
    asset: "",
    amount,
    due,
    reference: "ref",
  }
}

pub fn token_invoice(supplier: ByteArray, nonce: Int, amount: Int) -> Invoice {
  Invoice {
    ..ada_invoice(supplier, nonce, amount),
    policy: token_policy,
    asset: token_name,
  }
}

/// A signature only `mock_verify` accepts, so fuzzed tests need no real keys.
pub fn mock_sign(invoice: Invoice) -> SignedInvoice {
  SignedInvoice {
    invoice,
    signature: blake2b_256(
      bytearray.concat(invoice.supplier, serialise_data(invoice)),
    ),
  }
}

pub fn mock_verify(
  key: ByteArray,
  message: ByteArray,
  signature: ByteArray,
) -> Bool {
  signature == blake2b_256(bytearray.concat(key, message))
}

/// The output that pays `invoice` exactly, tagged with its receipt.
pub fn paying_output(invoice: Invoice) -> Output {
  let value = if invoice.policy == "" {
    from_lovelace(invoice.amount)
  } else {
    from_lovelace(ada_per_output)
      |> add(invoice.policy, invoice.asset, invoice.amount)
  }
  Output {
    address: invoice.payee,
    value,
    datum: InlineDatum(receipt_tag(invoice)),
    reference_script: None,
  }
}

pub fn wallet_output(value: Assets, state: MandateState) -> Output {
  let state_data: Data = state
  let datum: Data = wallet_types.WalletDatum {
    spenders: [Pair(mandate_hash, state_data)],
    depositors: [],
  }
  Output {
    address: address.from_script(wallet_hash),
    value,
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

/// The state after paying `invoices`: every paid supplier's last nonce advanced.
pub fn advanced(
  state: MandateState,
  invoices: List<SignedInvoice>,
) -> MandateState {
  let suppliers = list.map(
    state.suppliers,
    fn(Pair(key, terms)) {
      let paid = list.filter(invoices, fn(s) { s.invoice.supplier == key })
      when list.last(paid) is {
        Some(s) ->
          Pair(
            key,
            SupplierTerms {
              ..terms,
              last_nonce: s.invoice.nonce,
              spent_in_period: terms.spent_in_period + list.foldl(
                paid,
                0,
                fn(p, sum) { sum + p.invoice.amount },
              ),
            },
          )
        None -> Pair(key, terms)
      }
    },
  )
  MandateState { ..state, suppliers }
}

/// A transaction that pays `invoices` correctly out of the wallet. The
/// continuation is always the last output.
pub fn pay_tx(
  invoices: List<SignedInvoice>,
  state_in: MandateState,
) -> Transaction {
  let paying = list.map(invoices, fn(s) { paying_output(s.invoice) })
  let spent = list.foldl(
    paying,
    from_lovelace(fee),
    fn(o, acc) { merge(acc, o.value) },
  )
  let continuation = wallet_output(
    merge(start_value(), negate(spent)),
    advanced(state_in, invoices),
  )
  Transaction {
    ..placeholder,
    inputs: [
      Input {
        output_reference: mock_output_reference(0),
        output: wallet_output(start_value(), state_in),
      },
    ],
    outputs: list.concat(paying, [continuation]),
    reference_inputs: [mock_settings_input(False)],
    fee,
    extra_signatories: [agent],
    validity_range: interval.between(valid_from, valid_until),
  }
}

pub fn default_invoices() -> List<SignedInvoice> {
  [
    mock_sign(ada_invoice(supplier_a, 11, 1_000_000)),
    mock_sign(token_invoice(supplier_b, 1, 500)),
  ]
}

pub fn valid_tx() -> Transaction {
  pay_tx(default_invoices(), base_state())
}

/// Rewrites the continuation (the last output).
pub fn map_continuation(tx: Transaction, f: fn(Output) -> Output) -> Transaction {
  let count = list.length(tx.outputs)
  expect [continuation] = list.drop(tx.outputs, count - 1)
  Transaction {
    ..tx,
    outputs: list.concat(list.take(tx.outputs, count - 1), [f(continuation)]),
  }
}

pub fn with_continuation_state(
  tx: Transaction,
  state: MandateState,
) -> Transaction {
  map_continuation(tx, fn(o) { wallet_output(o.value, state) })
}

pub fn with_continuation_value(tx: Transaction, value: Assets) -> Transaction {
  map_continuation(tx, fn(o) { Output { ..o, value } })
}

pub fn without_assets() -> Assets {
  zero
}

pub fn input_ref() -> OutputReference {
  mock_output_reference(0)
}
