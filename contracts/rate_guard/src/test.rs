extern crate std;

use super::*;
use landed_types::ReflectorAsset;
use soroban_sdk::testutils::{Address as _, Ledger};
use test_support::{MockReflector, MockReflectorClient};

include!("../../landed_types/src/golden.rs");

const NOW: u64 = 1_796_580_900;
const MAX_AGE: u64 = 600;
const THB_PRICE: i128 = 2_936_410_848_511;

struct Setup<'a> {
    env: Env,
    admin: Address,
    oracle: MockReflectorClient<'a>,
    guard: RateGuardClient<'a>,
}

fn thb(env: &Env) -> Symbol {
    Symbol::new(env, "THB")
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(NOW);
    let admin = Address::generate(&env);
    let oracle_id = env.register(MockReflector, (14u32, 300u32));
    let guard_id = env.register(RateGuard, (admin.clone(), oracle_id.clone(), MAX_AGE));
    let oracle = MockReflectorClient::new(&env, &oracle_id);
    let guard = RateGuardClient::new(&env, &guard_id);
    guard.set_corridor(&admin, &thb(&env), &2, &true);
    oracle.set_price(&ReflectorAsset::Other(thb(&env)), &THB_PRICE, &(NOW - 100));
    Setup { env, admin, oracle, guard }
}

#[test]
fn golden_vectors_through_the_contract() {
    let s = setup();
    let zero_dec = Symbol::new(&s.env, "ZZZ");
    s.guard.set_corridor(&s.admin, &zero_dec, &0, &true);
    for (usdc, price, _decimals, minor, candidate, oracle, spread) in GOLDEN {
        let local = if minor == 2 { thb(&s.env) } else { zero_dec.clone() };
        s.oracle.set_price(&ReflectorAsset::Other(local.clone()), &price, &(NOW - 1));
        let e = s.guard.evaluate(&local, &usdc, &candidate);
        assert_eq!(e.oracle_local_minor, oracle);
        assert_eq!(e.spread_bps, spread);
        assert_eq!(e.oracle_price, price);
        assert_eq!(e.oracle_timestamp, NOW - 1);
    }
}

#[test]
fn boundary_equal_to_max_passes_and_one_bps_over_fails() {
    let s = setup();
    let local = Symbol::new(&s.env, "ZZZ");
    s.guard.set_corridor(&s.admin, &local, &0, &true);
    s.oracle.set_price(&ReflectorAsset::Other(local.clone()), &4_000_000_000, &NOW);
    // 1 USDC -> 25,000 exactly; 24,750 is exactly 100 bps under.
    assert_eq!(s.guard.check(&local, &10_000_000, &24_750, &100).spread_bps, 100);
    assert_eq!(
        s.guard.try_check(&local, &10_000_000, &24_750, &99),
        Err(Ok(Error::SpreadExceeded))
    );
}

#[test]
fn negative_spread_passes() {
    let s = setup();
    let local = Symbol::new(&s.env, "ZZZ");
    s.guard.set_corridor(&s.admin, &local, &0, &true);
    s.oracle.set_price(&ReflectorAsset::Other(local.clone()), &4_000_000_000, &NOW);
    assert_eq!(s.guard.check(&local, &10_000_000, &25_100, &0).spread_bps, -40);
}

#[test]
fn stale_oracle_is_refused() {
    let s = setup();
    s.oracle.set_price(&ReflectorAsset::Other(thb(&s.env)), &THB_PRICE, &(NOW - MAX_AGE - 1));
    assert_eq!(
        s.guard.try_evaluate(&thb(&s.env), &10_000_000, &3_000),
        Err(Ok(Error::OracleStale))
    );
    // Exactly at the age limit is still fresh.
    s.oracle.set_price(&ReflectorAsset::Other(thb(&s.env)), &THB_PRICE, &(NOW - MAX_AGE));
    assert!(s.guard.try_evaluate(&thb(&s.env), &10_000_000, &3_000).is_ok());
}

#[test]
fn missing_price_is_refused() {
    let s = setup();
    s.oracle.clear_price(&ReflectorAsset::Other(thb(&s.env)));
    assert_eq!(
        s.guard.try_evaluate(&thb(&s.env), &10_000_000, &3_000),
        Err(Ok(Error::OracleMissing))
    );
}

#[test]
fn zero_or_negative_price_is_refused() {
    let s = setup();
    for bad in [0i128, -1] {
        s.oracle.set_price(&ReflectorAsset::Other(thb(&s.env)), &bad, &NOW);
        assert_eq!(
            s.guard.try_evaluate(&thb(&s.env), &10_000_000, &3_000),
            Err(Ok(Error::OraclePriceInvalid))
        );
    }
}

#[test]
fn disabled_or_unknown_corridor_is_refused() {
    let s = setup();
    s.guard.set_corridor(&s.admin, &thb(&s.env), &2, &false);
    assert_eq!(
        s.guard.try_evaluate(&thb(&s.env), &10_000_000, &3_000),
        Err(Ok(Error::CorridorDisabled))
    );
    assert_eq!(
        s.guard.try_evaluate(&Symbol::new(&s.env, "VND"), &10_000_000, &3_000),
        Err(Ok(Error::CorridorDisabled))
    );
}

#[test]
fn zero_amount_and_negative_candidate_are_refused() {
    let s = setup();
    assert_eq!(s.guard.try_evaluate(&thb(&s.env), &0, &3_000), Err(Ok(Error::AmountInvalid)));
    assert_eq!(s.guard.try_evaluate(&thb(&s.env), &-5, &3_000), Err(Ok(Error::AmountInvalid)));
    assert_eq!(s.guard.try_evaluate(&thb(&s.env), &10_000_000, &-1), Err(Ok(Error::AmountInvalid)));
}

#[test]
fn overflow_is_an_error() {
    let s = setup();
    assert_eq!(
        s.guard.try_evaluate(&thb(&s.env), &i128::MAX, &3_000),
        Err(Ok(Error::Overflow))
    );
}

#[test]
fn only_admin_sets_corridors() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    assert_eq!(
        s.guard.try_set_corridor(&stranger, &thb(&s.env), &2, &true),
        Err(Ok(Error::NotAdmin))
    );
}

#[test]
fn set_corridor_requires_admin_signature() {
    let env = Env::default();
    let admin = Address::generate(&env);
    let oracle_id = env.register(MockReflector, (14u32, 300u32));
    let guard = RateGuardClient::new(&env, &env.register(RateGuard, (admin.clone(), oracle_id, MAX_AGE)));
    // No mocked auth: the admin's signature is missing.
    assert!(guard.try_set_corridor(&admin, &thb(&env), &2, &true).is_err());
}
