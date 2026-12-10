use agentspend/fixtures.{
  account, ada_invoice, agent, base_state, mandate_hash, mock_sign, owner,
  pay_tx, start_value, supplier_a, wallet_hash, wallet_output,
  with_continuation_state, with_continuation_value,
}
use agentspend/types.{
  Action, Manage, MandateState, Pay, SignedInvoice, SupplierTerms,
}
use aiken/primitive/bytearray
use cardano/address.{Script}
use cardano/certificate.{Certificate, RegisterCredential, UnregisterCredential}
use cardano/transaction.{InlineDatum, Input, Output, Transaction, placeholder}
use contracts_library/smart_wallet/types as wallet_types
use helpers.{
  mock_output_reference, test_settings_policy, test_settings_token_name,
}
use invoice_mandate

const real_signature =
  #"b3a568b320b6dd4c43655cab744f70b22d0901d8199a43b870806f512ca7a11131a9dfa7541186e89ce77ec8bddc0a3597a617dfd7fe89c7d546fdd76cf2e605"

fn withdraw(redeemer: Action, tx: Transaction) -> Bool {
  invoice_mandate.invoice_mandate.withdraw(
    Script(wallet_hash),
    account,
    owner,
    test_settings_policy,
    test_settings_token_name,
    redeemer,
    Script(mandate_hash),
    tx,
  )
}

fn publish(certificate: Certificate, tx: Transaction) -> Bool {
  invoice_mandate.invoice_mandate.publish(
    Script(wallet_hash),
    account,
    owner,
    test_settings_policy,
    test_settings_token_name,
    0,
    certificate,
    tx,
  )
}

// The signature is a real Ed25519 signature over the invoice's serialised Plutus
// data, made with the key that is supplier_a.
fn real_invoice(signature: ByteArray) -> SignedInvoice {
  SignedInvoice { invoice: ada_invoice(supplier_a, 11, 1_000_000), signature }
}

test pays_a_really_signed_invoice() {
  let invoice = real_invoice(real_signature)
  withdraw(Pay { invoices: [invoice] }, pay_tx([invoice], base_state()))
}

test fail_pays_with_a_forged_signature() fail {
  let invoice = real_invoice(bytearray.push(real_signature, 0))
  withdraw(Pay { invoices: [invoice] }, pay_tx([invoice], base_state()))
}

test fail_pays_when_the_invoice_differs_from_the_signed_one() fail {
  let invoice = SignedInvoice {
    invoice: ada_invoice(supplier_a, 11, 1_000_001),
    signature: real_signature,
  }
  withdraw(Pay { invoices: [invoice] }, pay_tx([invoice], base_state()))
}

fn manage_tx(next: MandateState, signers: List<ByteArray>) -> Transaction {
  Transaction {
    ..pay_tx([mock_sign(ada_invoice(supplier_a, 11, 1))], base_state()),
    extra_signatories: signers,
  }
    |> with_continuation_value(start_value())
    |> with_continuation_state(next)
}

test owner_manages_through_the_validator() {
  withdraw(
    Manage,
    manage_tx(MandateState { ..base_state(), cosign_above: 1 }, [owner]),
  )
}

test fail_agent_manages_through_the_validator() fail {
  withdraw(
    Manage,
    manage_tx(MandateState { ..base_state(), cosign_above: 1 }, [agent]),
  )
}

fn registration() -> Certificate {
  RegisterCredential { credential: Script(mandate_hash), deposit: Never }
}

fn registering(state: MandateState) -> Transaction {
  Transaction { ..placeholder, outputs: [wallet_output(start_value(), state)] }
}

test registers_a_valid_initial_state() {
  publish(registration(), registering(base_state()))
}

test fail_registers_an_ill_formed_state() fail {
  publish(
    registration(),
    registering(
      MandateState {
        ..base_state(),
        suppliers: [
          Pair(supplier_a, SupplierTerms { max_per_invoice: 0, last_nonce: 0 }),
        ],
      },
    ),
  )
}

test unregisters_when_the_wallet_drops_the_script() {
  let datum: Data = wallet_types.WalletDatum { spenders: [], depositors: [] }
  let without = Output {
    ..wallet_output(start_value(), base_state()),
    datum: InlineDatum(datum),
  }
  let tx = Transaction {
    ..registering(base_state()),
    inputs: [
      Input {
        output_reference: mock_output_reference(0),
        output: wallet_output(start_value(), base_state()),
      },
    ],
    outputs: [without],
  }
  publish(
    UnregisterCredential { credential: Script(mandate_hash), refund: Never },
    tx,
  )
}

test fail_unregisters_out_of_band() fail {
  publish(
    UnregisterCredential { credential: Script(mandate_hash), refund: Never },
    registering(base_state()),
  )
}
