//! Golden vectors and property checks for the fixed-point math.
use super::*;

include!("golden.rs");

#[test]
fn golden_vectors_match_reference() {
    for (usdc, price, decimals, minor, candidate, oracle, spread) in GOLDEN {
        let got = oracle_local_minor(usdc, price, decimals, minor).unwrap();
        assert_eq!(got, oracle, "oracle for usdc={usdc} price={price}");
        assert_eq!(spread_bps(got, candidate).unwrap(), spread, "spread for candidate={candidate}");
    }
}

#[test]
fn ceil_div_rounds_toward_positive_infinity() {
    assert_eq!(ceil_div(7, 2), Ok(4));
    assert_eq!(ceil_div(6, 2), Ok(3));
    assert_eq!(ceil_div(-7, 2), Ok(-3));
    assert_eq!(ceil_div(0, 5), Ok(0));
    assert_eq!(ceil_div(1, 0), Err(MathError::InvalidInput));
}

#[test]
fn rejects_non_positive_inputs() {
    assert_eq!(oracle_local_minor(0, 1, 14, 2), Err(MathError::InvalidInput));
    assert_eq!(oracle_local_minor(1, 0, 14, 2), Err(MathError::InvalidInput));
    assert_eq!(oracle_local_minor(1, -5, 14, 2), Err(MathError::InvalidInput));
    assert_eq!(spread_bps(0, 1), Err(MathError::InvalidInput));
    assert_eq!(spread_bps(10, -1), Err(MathError::InvalidInput));
}

#[test]
fn overflow_is_an_error_not_a_wrap() {
    assert_eq!(oracle_local_minor(i128::MAX, 1, 14, 2), Err(MathError::Overflow));
    assert_eq!(oracle_local_minor(1, i128::MAX, 14, 2), Err(MathError::Overflow));
    assert_eq!(oracle_local_minor(1, 1, 40, 2), Err(MathError::Overflow));
    assert_eq!(spread_bps(i128::MAX, 0), Err(MathError::Overflow));
}

/// Deterministic xorshift so the property checks need no extra crates.
fn next(seed: &mut u64) -> u64 {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 7;
    *seed ^= *seed << 17;
    *seed
}

#[test]
fn spread_is_monotonic_in_candidate() {
    let mut seed = 0x9e37_79b9_7f4a_7c15u64;
    for _ in 0..2_000 {
        let usdc = (next(&mut seed) % 1_000_000_000_000) as i128 + 1;
        let price = (next(&mut seed) % 10_000_000_000_000) as i128 + 1;
        let oracle = oracle_local_minor(usdc, price, 14, 2).unwrap();
        let a = (next(&mut seed) % (2 * oracle as u64 + 1)) as i128;
        let b = a + (next(&mut seed) % 1_000) as i128;
        let sa = spread_bps(oracle, a).unwrap();
        let sb = spread_bps(oracle, b).unwrap();
        assert!(sb <= sa, "higher candidate must not widen the spread");
    }
}

#[test]
fn oracle_amount_never_under_the_exact_value() {
    let mut seed = 0x2545_f491_4f6c_dd1du64;
    for _ in 0..2_000 {
        let usdc = (next(&mut seed) % 1_000_000_000_000) as i128 + 1;
        let price = (next(&mut seed) % 10_000_000_000_000) as i128 + 1;
        let oracle = oracle_local_minor(usdc, price, 14, 2).unwrap();
        // oracle * price * 10^7 >= usdc * 10^16 and (oracle - 1) * ... < it
        let lhs = oracle * price * 10_000_000;
        let target = usdc * 10i128.pow(16);
        assert!(lhs >= target);
        assert!((oracle - 1) * price * 10_000_000 < target);
    }
}
