use agentspend/types.{
  Invoice, MandateState, Receipt, SignedInvoice, SupplierTerms,
}
use aiken/builtin.{serialise_data}
use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{Signature, VerificationKey, VerificationKeyHash}
use aiken/interval.{Finite}
use aiken/primitive/bytearray
use cardano/address.{Credential, Script}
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

/// The wallet's NFT unit. The wallet policy is one-shot, so this is unique per wallet.
pub fn account_unit(wallet: Wallet) -> ByteArray {
  expect Script(policy) = wallet.credential
  bytearray.concat(policy, wallet.token_name)
}

/// Well-formed state: unique 32-byte supplier keys, a positive period length, no negative values.
pub fn state_valid(state: MandateState) -> Bool {
  let keys = pairs.keys(state.suppliers)
  and {
    state.ada_per_output >= 0,
    state.period_ms > 0,
    list.length(keys) == list.length(list.unique(keys)),
    list.all(
      state.suppliers,
      fn(Pair(key, terms)) {
        and {
          builtin.length_of_bytearray(key) == 32,
          terms.policy != "" || terms.asset == "",
          terms.max_per_invoice >= 0,
          terms.cosign_above >= 0,
          terms.max_per_period >= 0,
          terms.period >= 0,
          terms.spent_in_period >= 0,
          terms.last_nonce >= 0,
        }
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
  expect Finite(lower) = self.validity_range.lower_bound.bound_type
  expect Finite(upper) = self.validity_range.upper_bound.bound_type
  let current = state_in(self, wallet)
  let next = state_out(self, wallet)
  let period = lower / current.period_ms
  let period_end = ( period + 1 ) * current.period_ms
  let within_period = if self.validity_range.upper_bound.is_inclusive {
    upper < period_end
  } else {
    upper <= period_end
  }
  let owner_signed = list.has(self.extra_signatories, wallet.owner)
  when
    advance(
      current.suppliers,
      invoices,
      account_unit(wallet),
      upper,
      period,
      owner_signed,
      verify,
    )
  is {
    None -> False
    Some(suppliers) -> and {
        !list.is_empty(invoices),
        lower >= 0,
        within_period,
        !protocol_settings.read(self, settings_policy, settings_token_name).pause_protocol,
        next == MandateState { ..current, suppliers },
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
          None -> False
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

/// Checks every invoice and returns the supplier terms with each last nonce and
/// period spend advanced. Threading the updated terms makes a repeated or lower
/// nonce fail and sums the invoices of one supplier against its period cap.
fn advance(
  suppliers: Pairs<VerificationKey, SupplierTerms>,
  invoices: List<SignedInvoice>,
  account: ByteArray,
  upper: Int,
  period: Int,
  owner_signed: Bool,
  verify: Verify,
) -> Option<Pairs<VerificationKey, SupplierTerms>> {
  when invoices is {
    [] -> Some(suppliers)
    [SignedInvoice { invoice, signature }, ..rest] ->
      when pairs.get_first(suppliers, invoice.supplier) is {
        None -> None
        Some(terms) -> {
          // A stored period ahead of the current one is never valid.
          let spent = if terms.period == period {
            terms.spent_in_period
          } else {
            0
          }
          if and {
            terms.period <= period,
            invoice.account == account,
            invoice.policy == terms.policy,
            invoice.asset == terms.asset,
            invoice.amount > 0,
            invoice.amount <= terms.max_per_invoice,
            spent + invoice.amount <= terms.max_per_period,
            invoice.amount <= terms.cosign_above || owner_signed,
            invoice.nonce > terms.last_nonce,
            upper <= invoice.due,
            verify(invoice.supplier, serialise_data(invoice), signature),
          } {
            let bumped = pairs.map(
              suppliers,
              fn(key, t) {
                if key == invoice.supplier {
                  SupplierTerms {
                    ..t,
                    last_nonce: invoice.nonce,
                    period,
                    spent_in_period: spent + invoice.amount,
                  }
                } else {
                  t
                }
              },
            )
            advance(bumped, rest, account, upper, period, owner_signed, verify)
          } else {
            None
          }
        }
      }
  }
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
