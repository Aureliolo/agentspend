use agentspend/types.{
  Invoice, MandateState, Receipt, SignedInvoice, SupplierTerms,
}
use aiken/builtin.{serialise_data}
use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{Signature, VerificationKey, VerificationKeyHash}
use aiken/interval.{Finite}
use cardano/address.{Credential}
use cardano/assets.{AssetName, Assets, PolicyId}
use cardano/transaction.{InlineDatum, Output, Transaction}
use contracts_library/smart_wallet/checks.{sum_at_credential}
use contracts_library/smart_wallet/withdrawal
use protocol_settings

pub type Verify =
  fn(VerificationKey, ByteArray, Signature) -> Bool

/// Where the wallet sits and who may do what, fixed by the validator parameters.
pub type Wallet {
  credential: Credential,
  token_name: AssetName,
  own_hash: ByteArray,
  owner: VerificationKeyHash,
}

/// Well-formed state: unique 32-byte supplier keys, positive caps, no negative values.
pub fn state_valid(state: MandateState) -> Bool {
  let keys = pairs.keys(state.suppliers)
  and {
    state.cosign_above >= 0,
    state.ada_per_output >= 0,
    list.length(keys) == list.length(list.unique(keys)),
    list.all(
      state.suppliers,
      fn(Pair(key, terms)) {
        builtin.length_of_bytearray(key) == 32 && terms.max_per_invoice > 0 && terms.last_nonce >= 0
      },
    ),
  }
}

/// Pay invoices from the wallet. `verify` is injected so tests can fuzz without real signatures.
pub fn pay(
  self: Transaction,
  wallet: Wallet,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  invoices: List<SignedInvoice>,
  verify: Verify,
) -> Bool {
  expect Finite(upper) = self.validity_range.upper_bound.bound_type
  let current = state_in(self, wallet)
  let next = state_out(self, wallet)
  when
    advance(current.suppliers, invoices, wallet.token_name, upper, verify)
  is {
    None -> False
    Some(suppliers) -> and {
        !list.is_empty(invoices),
        !protocol_settings.read(self, settings_policy, settings_token_name).pause_protocol,
        next == MandateState { ..current, suppliers },
        cosigned(self, wallet, current.cosign_above, invoices),
        list.all(invoices, fn(signed) { paid(self.outputs, signed.invoice) }),
        outflow_within(self, wallet, current.ada_per_output, invoices),
      }
  }
}

/// The owner edits the state without moving funds.
pub fn manage(self: Transaction, wallet: Wallet) -> Bool {
  let current = state_in(self, wallet)
  let next = state_out(self, wallet)
  and {
    list.has(self.extra_signatories, wallet.owner),
    state_valid(next),
    assets.match(
      wallet_value_out(self, wallet),
      wallet_value_in(self, wallet),
      >=,
    ),
    list.all(
      current.suppliers,
      fn(Pair(key, terms)) {
        when pairs.get_first(next.suppliers, key) is {
          Some(kept) -> kept.last_nonce >= terms.last_nonce
          None -> True
        }
      },
    ),
  }
}

fn state_in(self: Transaction, wallet: Wallet) -> MandateState {
  expect state: MandateState = withdrawal.own_withdrawal_data_in(
    self,
    wallet.credential,
    wallet.token_name,
    wallet.own_hash,
  )
  state
}

fn state_out(self: Transaction, wallet: Wallet) -> MandateState {
  expect state: MandateState = withdrawal.own_withdrawal_data(
    self,
    wallet.credential,
    wallet.token_name,
    wallet.own_hash,
  )
  state
}

fn wallet_value_in(self: Transaction, wallet: Wallet) -> Assets {
  sum_at_credential(
    list.map(self.inputs, fn(input) { input.output }),
    wallet.credential,
    wallet.token_name,
  )
}

fn wallet_value_out(self: Transaction, wallet: Wallet) -> Assets {
  sum_at_credential(self.outputs, wallet.credential, wallet.token_name)
}

/// Checks every invoice and returns the supplier terms with each last nonce advanced.
/// Threading the updated terms makes a repeated or lower nonce fail.
fn advance(
  suppliers: Pairs<VerificationKey, SupplierTerms>,
  invoices: List<SignedInvoice>,
  account: AssetName,
  upper: Int,
  verify: Verify,
) -> Option<Pairs<VerificationKey, SupplierTerms>> {
  when invoices is {
    [] -> Some(suppliers)
    [SignedInvoice { invoice, signature }, ..rest] ->
      when pairs.get_first(suppliers, invoice.supplier) is {
        None -> None
        Some(terms) ->
          if and {
            invoice.account == account,
            invoice.amount > 0,
            invoice.amount <= terms.max_per_invoice,
            invoice.nonce > terms.last_nonce,
            upper <= invoice.due,
            invoice.policy != "" || invoice.asset == "",
            verify(invoice.supplier, serialise_data(invoice), signature),
          } {
            let bumped = pairs.map(
              suppliers,
              fn(key, t) {
                if key == invoice.supplier {
                  SupplierTerms { ..t, last_nonce: invoice.nonce }
                } else {
                  t
                }
              },
            )
            advance(bumped, rest, account, upper, verify)
          } else {
            None
          }
      }
  }
}

fn cosigned(
  self: Transaction,
  wallet: Wallet,
  cosign_above: Int,
  invoices: List<SignedInvoice>,
) -> Bool {
  !list.any(invoices, fn(signed) { signed.invoice.amount > cosign_above }) || list.has(
    self.extra_signatories,
    wallet.owner,
  )
}

/// The inline datum that marks an output as paying this invoice.
pub fn receipt_tag(invoice: Invoice) -> Data {
  let tag: Data = Receipt {
    account: invoice.account,
    supplier: invoice.supplier,
    nonce: invoice.nonce,
  }
  tag
}

/// The outputs tagged with this invoice's receipt hold at least its amount.
fn paid(outputs: List<Output>, invoice: Invoice) -> Bool {
  let tag = receipt_tag(invoice)
  let received = list.foldl(
    outputs,
    0,
    fn(output, total) {
      if output.address == invoice.payee && output.datum == InlineDatum(tag) {
        total + assets.quantity_of(output.value, invoice.policy, invoice.asset)
      } else {
        total
      }
    },
  )
  received >= invoice.amount
}

/// Nothing leaves the wallet beyond the invoiced amounts, plus the fee and the
/// per-output ADA allowance for token invoices.
fn outflow_within(
  self: Transaction,
  wallet: Wallet,
  ada_per_output: Int,
  invoices: List<SignedInvoice>,
) -> Bool {
  let invoiced = list.foldl(
    invoices,
    assets.zero,
    fn(signed, acc) {
      let Invoice { policy, asset, amount, .. } = signed.invoice
      assets.add(acc, policy, asset, amount)
    },
  )
  let token_invoices = list.count(
    invoices,
    fn(signed) { signed.invoice.policy != "" },
  )
  let ada_allowed = assets.lovelace_of(invoiced) + ada_per_output * token_invoices + self.fee
  let net = assets.merge(
    wallet_value_in(self, wallet),
    assets.negate(wallet_value_out(self, wallet)),
  )
  list.all(
    assets.flatten(net),
    fn((policy, asset, quantity)) {
      if policy == "" {
        quantity <= ada_allowed
      } else {
        quantity <= assets.quantity_of(invoiced, policy, asset)
      }
    },
  )
}
