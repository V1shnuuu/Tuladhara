extern crate std;

use super::*;
use landed_types::{DeliveryBasis, DAY_IN_LEDGERS};
use soroban_sdk::testutils::{storage::Persistent, Address as _};

fn receipt(env: &Env, id: u64, usdc: i128, spread_paid: i128) -> Receipt {
    Receipt {
        id,
        local: Symbol::new(env, "THB"),
        usdc_amount: usdc,
        oracle_local_open: 1_702_760,
        quoted_local_minor: 1_692_543,
        paid_local_minor: 1_692_543,
        delivered_local_minor: 1_692_543,
        spread_open_bps: 61,
        spread_paid_bps: spread_paid,
        basis: DeliveryBasis::Recipient,
        finalized_at: 1_796_580_900,
    }
}

fn setup<'a>() -> (Env, Address, Address, ReceiptsClient<'a>) {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let writer = Address::generate(&env);
    let client = ReceiptsClient::new(&env, &env.register(Receipts, (admin.clone(),)));
    client.set_writer(&admin, &writer);
    (env, admin, writer, client)
}

#[test]
fn records_and_reads_back() {
    let (env, _, _, c) = setup();
    let r = receipt(&env, 1, 5_000_000_000, 61);
    c.record(&r);
    assert_eq!(c.get(&1), r);
    assert_eq!(c.try_get(&2), Err(Ok(Error::NotFound)));
}

#[test]
fn record_requires_the_writer_signature() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let writer = Address::generate(&env);
    let c = ReceiptsClient::new(&env, &env.register(Receipts, (admin.clone(),)));
    env.mock_all_auths();
    c.set_writer(&admin, &writer);
    c.record(&receipt(&env, 1, 10, 1));
    let auths = env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, writer);
}

#[test]
fn record_without_writer_set_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let c = ReceiptsClient::new(&env, &env.register(Receipts, (Address::generate(&env),)));
    assert_eq!(c.try_record(&receipt(&env, 1, 10, 1)), Err(Ok(Error::WriterNotSet)));
}

#[test]
fn writer_can_be_set_only_once_and_only_by_admin() {
    let (env, admin, _, c) = setup();
    let other = Address::generate(&env);
    assert_eq!(c.try_set_writer(&admin, &other), Err(Ok(Error::WriterAlreadySet)));
    assert_eq!(c.try_set_writer(&other, &other), Err(Ok(Error::NotAdmin)));
}

#[test]
fn duplicate_id_rejected() {
    let (env, _, _, c) = setup();
    c.record(&receipt(&env, 7, 10, 1));
    assert_eq!(c.try_record(&receipt(&env, 7, 10, 1)), Err(Ok(Error::DuplicateReceipt)));
}

#[test]
fn stats_accumulate_volume_weighted_spread() {
    let (env, _, _, c) = setup();
    c.record(&receipt(&env, 1, 100, 50));
    c.record(&receipt(&env, 2, 300, -10));
    let s = c.stats(&Symbol::new(&env, "THB"));
    assert_eq!(s, CorridorStats { count: 2, total_usdc: 400, spread_weighted_sum: 100 * 50 + 300 * -10 });
    assert_eq!(c.stats(&Symbol::new(&env, "BRL")), CorridorStats { count: 0, total_usdc: 0, spread_weighted_sum: 0 });
}

#[test]
fn ring_buffer_keeps_last_fifty_in_order() {
    let (env, _, _, c) = setup();
    for id in 1..=60u64 {
        c.record(&receipt(&env, id, 10, 1));
    }
    let recent = c.recent(&Symbol::new(&env, "THB"));
    assert_eq!(recent.len(), RING_CAPACITY);
    assert_eq!(recent.first().unwrap(), 11);
    assert_eq!(recent.last().unwrap(), 60);
    assert_eq!(c.stats(&Symbol::new(&env, "THB")).count, 60);
}

#[test]
fn writes_extend_ttl() {
    let (env, _, _, c) = setup();
    c.record(&receipt(&env, 1, 10, 1));
    let ttl = env.as_contract(&c.address, || env.storage().persistent().get_ttl(&Key::Receipt(1)));
    assert!(ttl >= 30 * DAY_IN_LEDGERS - 1, "ttl was {ttl}");
}
