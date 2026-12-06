#![no_std]
//! Shared constants, state enums, cross-contract records and the fixed-point
//! math that bounds a quote against the oracle (ADR-003).

use soroban_sdk::{contractclient, contracttype, Address, Env, Map, Symbol};

pub const BPS_DENOM: i128 = 10_000;
pub const USDC_DECIMALS: u32 = 7;

/// About 5 s per ledger (U7).
pub const DAY_IN_LEDGERS: u32 = 17_280;
pub const TTL_THRESHOLD: u32 = 7 * DAY_IN_LEDGERS;
pub const TTL_BUMP: u32 = 30 * DAY_IN_LEDGERS;

/// On-chain remittance state machine (spec section 3.3).
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum State {
    Opened,
    EscrowReady,
    Funded,
    Paid,
    Delivered,
    Disputed,
    Finalized,
    Resolved,
    Refunded,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DeliveryBasis {
    Recipient,
    Optimistic,
    Arbiter,
}

/// One oracle measurement of a candidate local amount.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Evaluation {
    pub oracle_local_minor: i128,
    pub spread_bps: i128,
    pub oracle_price: i128,
    pub oracle_timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub id: u64,
    pub local: Symbol,
    pub usdc_amount: i128,
    pub oracle_local_open: i128,
    pub quoted_local_minor: i128,
    pub paid_local_minor: i128,
    pub delivered_local_minor: i128,
    pub spread_open_bps: i128,
    pub spread_paid_bps: i128,
    pub basis: DeliveryBasis,
    pub finalized_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CorridorStats {
    pub count: u64,
    pub total_usdc: i128,
    pub spread_weighted_sum: i128,
}

/// Reflector (SEP-40) asset key. Field order and names match the deployed
/// oracle `CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W` (U3).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ReflectorAsset {
    Stellar(Address),
    Other(Symbol),
}

/// Reflector price record: `price / 10^decimals()` USD per unit; `timestamp` in seconds.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "ReflectorClient")]
pub trait ReflectorInterface {
    fn decimals(env: Env) -> u32;
    fn lastprice(env: Env, asset: ReflectorAsset) -> Option<PriceData>;
}

/// Interface of the rate guard, as called by the remittance contract.
#[contractclient(name = "RateGuardClient")]
pub trait RateGuardInterface {
    fn check(
        env: Env,
        local: Symbol,
        usdc_amount: i128,
        candidate_local_minor: i128,
        max_spread_bps: i128,
    ) -> Evaluation;
}

/// Interface of the receipts store, as called by the remittance contract.
#[contractclient(name = "ReceiptsClient")]
pub trait ReceiptsInterface {
    fn record(env: Env, receipt: Receipt);
}

/// Interface of the escrow agent, as called by the remittance contract.
#[contractclient(name = "EscrowAgentClient")]
pub trait EscrowAgentInterface {
    fn resolve(
        env: Env,
        escrow: Address,
        trustless_work_fee_to: Address,
        distributions: Map<Address, i128>,
    );
}

/// Errors from the fixed-point math. Callers map them to their own codes.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum MathError {
    Overflow,
    InvalidInput,
}

fn pow10(exp: u32) -> Result<i128, MathError> {
    10i128.checked_pow(exp).ok_or(MathError::Overflow)
}

/// Ceiling division for a positive divisor (rounds toward +infinity).
pub fn ceil_div(numerator: i128, denominator: i128) -> Result<i128, MathError> {
    if denominator <= 0 {
        return Err(MathError::InvalidInput);
    }
    let quotient = numerator / denominator;
    if numerator % denominator != 0 && numerator > 0 {
        quotient.checked_add(1).ok_or(MathError::Overflow)
    } else {
        Ok(quotient)
    }
}

/// Local minor units the oracle implies for `usdc_amount` (7 decimals), when
/// the oracle quotes USD per one local unit with `oracle_decimals` decimals
/// (proven by spike U3). Rounded up: the stricter side for the provider.
///
/// `ceil(usdc_amount * 10^(oracle_decimals + local_minor_decimals) / (price * 10^7))`
pub fn oracle_local_minor(
    usdc_amount: i128,
    price: i128,
    oracle_decimals: u32,
    local_minor_decimals: u32,
) -> Result<i128, MathError> {
    if usdc_amount <= 0 || price <= 0 {
        return Err(MathError::InvalidInput);
    }
    let scale = pow10(
        oracle_decimals
            .checked_add(local_minor_decimals)
            .ok_or(MathError::Overflow)?,
    )?;
    let numerator = usdc_amount.checked_mul(scale).ok_or(MathError::Overflow)?;
    let denominator = price
        .checked_mul(pow10(USDC_DECIMALS)?)
        .ok_or(MathError::Overflow)?;
    ceil_div(numerator, denominator)
}

/// How far `candidate` sits below `oracle`, in basis points, rounded up.
/// Negative when the candidate beats the market.
///
/// `ceil((oracle - candidate) * 10_000 / oracle)`
pub fn spread_bps(oracle_local_minor: i128, candidate_local_minor: i128) -> Result<i128, MathError> {
    if oracle_local_minor <= 0 || candidate_local_minor < 0 {
        return Err(MathError::InvalidInput);
    }
    let gap = oracle_local_minor
        .checked_sub(candidate_local_minor)
        .ok_or(MathError::Overflow)?;
    let scaled = gap.checked_mul(BPS_DENOM).ok_or(MathError::Overflow)?;
    ceil_div(scaled, oracle_local_minor)
}

#[cfg(test)]
mod test;
