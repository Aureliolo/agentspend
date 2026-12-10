use aiken/crypto.{Signature, VerificationKey}
use cardano/address.{Address}
use cardano/assets.{AssetName, PolicyId}

/// The record a supplier signs. Its field order is part of the signed bytes.
pub type Invoice {
  account: AssetName,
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
  account: AssetName,
  supplier: VerificationKey,
  nonce: Int,
}

pub type SupplierTerms {
  max_per_invoice: Int,
  last_nonce: Int,
}

/// The state the wallet datum keeps for this script.
pub type MandateState {
  suppliers: Pairs<VerificationKey, SupplierTerms>,
  cosign_above: Int,
  ada_per_output: Int,
}

pub type Action {
  Pay { invoices: List<SignedInvoice> }
  Manage
}
