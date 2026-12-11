use agentspend/fixtures.{
  account, ada_invoice, agent, base_state, mandate_hash, mock_sign, owner,
  pay_tx, start_value, supplier_a, wallet_hash, wallet_output,
  with_continuation_state, with_continuation_value,
}
use agentspend/types.{Action, Invoice, Manage, MandateState, Pay, SignedInvoice}
use cardano/address.{Script}
use cardano/certificate.{Certificate, RegisterCredential, UnregisterCredential}
use cardano/transaction.{InlineDatum, Input, Output, Transaction, placeholder}
use contracts_library/smart_wallet/types as wallet_types
use helpers.{
  mock_output_reference, test_settings_policy, test_settings_token_name,
}
use invoice_mandate

// A well-formed 64-byte signature over the same invoice, made with another key.
const wrong_key_signature =
  #"88d34c51578f6190b3d83bcdf052de753ebf3f11ae7f2ea5cf29607855cbe605b03d320dddc290e680d48045e2d6b3652adca9d76d8c7669a50b6b82e4bc360e"

const real_signature =
  #"2362735a10e8f88e40d27aedf47c603fc20a3f38d19390d0b2a95239ad89b67bf4bf68455b82db0fcc9e5599f10dd3aa879203f6f99115b26280cb1bff08970f"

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
  let invoice = real_invoice(wrong_key_signature)
  withdraw(Pay { invoices: [invoice] }, pay_tx([invoice], base_state()))
}

test fail_pays_a_swapped_payee_under_the_original_signature() fail {
  let signed = ada_invoice(supplier_a, 11, 1_000_000)
  let invoice = SignedInvoice {
    invoice: Invoice {
      ..signed,
      payee: address.from_verification_key(
        #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      ),
    },
    signature: real_signature,
  }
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
    manage_tx(MandateState { ..base_state(), ada_per_output: 1 }, [owner]),
  )
}

test fail_agent_manages_through_the_validator() fail {
  withdraw(
    Manage,
    manage_tx(MandateState { ..base_state(), ada_per_output: 1 }, [agent]),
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
    registering(MandateState { ..base_state(), period_ms: 0 }),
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
