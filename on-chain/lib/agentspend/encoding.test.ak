//// The bytes the off-chain code writes, from spec/invoice-vectors.json, against what the
//// validator decodes and signs over.

use aiken/builtin.{serialise_data}
use aiken/crypto.{verify_ed25519_signature}
use agentspend/types.{
  Invoice, Manage, MandateState, Pay, Receipt, SignedInvoice, SupplierTerms,
}
use cardano/address.{Address, Inline, VerificationKey}

const account =
  #"ccccccccccccccccccccccccccccccccccccccccccccccccccccccccaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

const supplier =
  #"8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c"

const signature =
  #"52daf6dd31e0480e6f64cdb7c0d59a612bcbfadedc7b147aa9dd3f63213d8e314e576cc5665ca62b7942afde465e46979b5b12a82753ac4e01aa08940a12280a"

fn invoice() -> Invoice {
  Invoice {
    account,
    supplier,
    nonce: 7,
    payee: Address {
      payment_credential: VerificationKey(
        #"9493315cd92eb5d8c4304e67b7e16ae36d61d34502694657811a2c8e",
      ),
      stake_credential: Some(
        Inline(
          VerificationKey(
            #"32c728d3861e164cab28cb8f006448139c8f1740ffb8e7aa9e5232dc",
          ),
        ),
      ),
    },
    policy: #"",
    asset: #"",
    amount: 2500000,
    due: 1800000000000,
    reference: #"cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd",
  }
}

test mandate_state_matches_vector() {
  let state =
    MandateState {
      suppliers: [
        Pair(
          supplier,
          SupplierTerms {
            policy: #"",
            asset: #"",
            max_per_invoice: 20000000,
            cosign_above: 10000000,
            max_per_period: 40000000,
            period: 5,
            spent_in_period: 7,
            last_nonce: 3,
          },
        ),
        Pair(
          #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          SupplierTerms {
            policy: #"abababababababababababababababababababababababababababab",
            asset: #"544f4b",
            max_per_invoice: 5,
            cosign_above: 4,
            max_per_period: 9,
            period: 0,
            spent_in_period: 0,
            last_nonce: 0,
          },
        ),
      ],
      ada_per_output: 2000000,
      period_ms: 86400000,
    }
  serialise_data(state) == #"d8799fa258208a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5cd8799f40401a01312d001a009896801a02625a00050703ff5820bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbd8799f581cabababababababababababababababababababababababababababab43544f4b050409000000ff1a001e84801a05265c00ff"
}

test receipt_matches_vector() {
  serialise_data(Receipt { account, supplier, nonce: 7 }) == #"d8799f583cccccccccccccccccccccccccccccccccccccccccccccccccccccccccaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa58208a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c07ff"
}

test pay_and_manage_match_vectors() {
  let pay = Pay { invoices: [SignedInvoice { invoice: invoice(), signature }] }
  and {
    serialise_data(pay) == #"d8799f9fd8799fd8799f583cccccccccccccccccccccccccccccccccccccccccccccccccccccccccaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa58208a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c07d8799fd8799f581c9493315cd92eb5d8c4304e67b7e16ae36d61d34502694657811a2c8effd8799fd8799fd8799f581c32c728d3861e164cab28cb8f006448139c8f1740ffb8e7aa9e5232dcffffffff40401a002625a01b000001a3185c50005820cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdff584052daf6dd31e0480e6f64cdb7c0d59a612bcbfadedc7b147aa9dd3f63213d8e314e576cc5665ca62b7942afde465e46979b5b12a82753ac4e01aa08940a12280affffff",
    serialise_data(Manage) == #"d87a80",
  }
}

test invoice_signature_verifies() {
  verify_ed25519_signature(supplier, serialise_data(invoice()), signature)
}
