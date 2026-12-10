use agentspend/logic.{Wallet}
use agentspend/types.{Action, Manage, MandateState, Pay}
use aiken/crypto.{VerificationKeyHash, verify_ed25519_signature}
use cardano/address.{Credential, Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/smart_wallet/withdrawal

/// Delegated withdraw-0 spender script of the smart wallet: the agent pays only
/// invoices that approved suppliers signed.
validator invoice_mandate(
  wallet: Credential,
  wallet_token_name: AssetName,
  owner: VerificationKeyHash,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) {
  publish(_redeemer: Data, certificate: Certificate, self: Transaction) {
    withdrawal.reference_publish(
      certificate,
      self,
      wallet,
      wallet_token_name,
      withdrawal.Spender,
      fn(data) {
        expect state: MandateState = data
        logic.state_valid(state)
      },
    )
  }

  withdraw(redeemer: Action, account: Credential, self: Transaction) {
    expect Script(own_hash) = account
    let context = Wallet {
      credential: wallet,
      token_name: wallet_token_name,
      own_hash,
      owner,
    }
    when redeemer is {
      Pay { invoices } ->
        logic.pay(
          self,
          context,
          settings_policy,
          settings_token_name,
          invoices,
          verify_ed25519_signature,
        )
      Manage -> logic.manage(self, context)
    }
  }

  else(_) {
    fail
  }
}
