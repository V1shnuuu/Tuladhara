//! The message ReceiptProof decodes on Ethereum: thirteen static ABI words.

use landed_types::{DeliveryBasis, Receipt};

pub const VERSION: u64 = 1;
const WORD: usize = 32;
pub const LENGTH: usize = 13 * WORD;

fn uint(value: u64) -> [u8; WORD] {
    let mut word = [0; WORD];
    word[24..].copy_from_slice(&value.to_be_bytes());
    word
}

/// int256, sign-extended.
fn int(value: i128) -> [u8; WORD] {
    let mut word = [if value < 0 { 0xff } else { 0 }; WORD];
    word[16..].copy_from_slice(&value.to_be_bytes());
    word
}

fn basis_code(basis: DeliveryBasis) -> u64 {
    match basis {
        DeliveryBasis::Recipient => 0,
        DeliveryBasis::Optimistic => 1,
        DeliveryBasis::Arbiter => 2,
    }
}

/// `currency` and `order_id` are bytes32: left-aligned and zero-padded.
pub fn encode(receipt: &Receipt, currency: [u8; WORD], order_id: [u8; WORD]) -> [u8; LENGTH] {
    let words = [
        uint(VERSION),
        uint(receipt.id),
        int(receipt.usdc_amount),
        int(receipt.oracle_local_open),
        int(receipt.quoted_local_minor),
        int(receipt.paid_local_minor),
        int(receipt.delivered_local_minor),
        int(receipt.spread_open_bps),
        int(receipt.spread_paid_bps),
        uint(basis_code(receipt.basis)),
        uint(receipt.finalized_at),
        currency,
        order_id,
    ];
    let mut out = [0; LENGTH];
    let (slots, _) = out.as_chunks_mut::<WORD>();
    slots.copy_from_slice(&words);
    out
}
