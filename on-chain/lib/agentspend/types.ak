use aiken/crypto.{Signature, VerificationKey}
use cardano/address.{Address}
use cardano/assets.{AssetName, PolicyId}

/// The record a supplier signs. Its field order is part of the signed bytes.
/// `account` is the wallet's full NFT unit: policy id then asset name.
pub type Invoice {
  account: ByteArray,
  supplier: VerificationKey,
  nonce: Int,
  payee: Address,
  policy: PolicyId,
  asset: AssetName,
  amount: Int,
  due: Int,
  reference: ByteArray,
}

pub type SignedInvoice {
  invoice: Invoice,
  signature: Signature,
}

/// Inline datum tag on the output that pays one invoice.
pub type Receipt {
  account: ByteArray,
  supplier: VerificationKey,
  nonce: Int,
}

/// What one supplier may invoice. Every amount is in the supplier's one asset.
/// A supplier is switched off by setting its caps to 0, never by removal.
/// `period` is the index of the period `spent_in_period` was counted in.
pub type SupplierTerms {
  policy: PolicyId,
  asset: AssetName,
  max_per_invoice: Int,
  cosign_above: Int,
  max_per_period: Int,
  period: Int,
  spent_in_period: Int,
  last_nonce: Int,
}

/// The state the wallet datum keeps for this script.
pub type MandateState {
  suppliers: Pairs<VerificationKey, SupplierTerms>,
  ada_per_output: Int,
  period_ms: Int,
}

pub type Action {
  Pay { invoices: List<SignedInvoice> }
  Manage
}
