#![no_std]
//! Measures a candidate local amount against the Reflector fiat oracle and
//! enforces a sender's maximum spread. One job: measure and enforce (ADR-002).

use landed_types::{
    oracle_local_minor, spread_bps, Evaluation, MathError, ReflectorAsset, ReflectorClient,
    TTL_BUMP, TTL_THRESHOLD,
};
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Env, Symbol};

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    CorridorDisabled = 101,
    OracleMissing = 102,
    OracleStale = 103,
    OraclePriceInvalid = 104,
    AmountInvalid = 105,
    SpreadExceeded = 106,
    Overflow = 107,
    NotAdmin = 108,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Corridor {
    pub minor_decimals: u32,
    pub enabled: bool,
}

#[contracttype]
enum Key {
    Admin,
    Reflector,
    MaxOracleAge,
    Corridor(Symbol),
}

fn map_math(err: MathError) -> Error {
    match err {
        MathError::Overflow => Error::Overflow,
        MathError::InvalidInput => Error::AmountInvalid,
    }
}

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_BUMP);
}

fn corridor(env: &Env, local: &Symbol) -> Result<Corridor, Error> {
    let key = Key::Corridor(local.clone());
    let found: Option<Corridor> = env.storage().persistent().get(&key);
    match found {
        Some(c) if c.enabled => {
            env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_BUMP);
            Ok(c)
        }
        _ => Err(Error::CorridorDisabled),
    }
}

#[contract]
pub struct RateGuard;

#[contractimpl]
impl RateGuard {
    pub fn __constructor(env: Env, admin: Address, reflector: Address, max_oracle_age_secs: u64) {
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Reflector, &reflector);
        s.set(&Key::MaxOracleAge, &max_oracle_age_secs);
        bump_instance(&env);
    }

    pub fn set_corridor(
        env: Env,
        admin: Address,
        local: Symbol,
        minor_decimals: u32,
        enabled: bool,
    ) -> Result<(), Error> {
        let stored: Address = env.storage().instance().get(&Key::Admin).unwrap();
        if admin != stored {
            return Err(Error::NotAdmin);
        }
        admin.require_auth();
        let key = Key::Corridor(local);
        env.storage().persistent().set(&key, &Corridor { minor_decimals, enabled });
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_BUMP);
        bump_instance(&env);
        Ok(())
    }

    /// Read-only measurement of `candidate_local_minor` against the oracle.
    pub fn evaluate(
        env: Env,
        local: Symbol,
        usdc_amount: i128,
        candidate_local_minor: i128,
    ) -> Result<Evaluation, Error> {
        let corridor = corridor(&env, &local)?;
        if usdc_amount <= 0 || candidate_local_minor < 0 {
            return Err(Error::AmountInvalid);
        }
        let s = env.storage().instance();
        let reflector: Address = s.get(&Key::Reflector).unwrap();
        let max_age: u64 = s.get(&Key::MaxOracleAge).unwrap();
        let oracle = ReflectorClient::new(&env, &reflector);
        let reading = oracle
            .lastprice(&ReflectorAsset::Other(local))
            .ok_or(Error::OracleMissing)?;
        if reading.price <= 0 {
            return Err(Error::OraclePriceInvalid);
        }
        let deadline = reading.timestamp.checked_add(max_age).ok_or(Error::Overflow)?;
        if env.ledger().timestamp() > deadline {
            return Err(Error::OracleStale);
        }
        let market = oracle_local_minor(
            usdc_amount,
            reading.price,
            oracle.decimals(),
            corridor.minor_decimals,
        )
        .map_err(map_math)?;
        let spread = spread_bps(market, candidate_local_minor).map_err(map_math)?;
        Ok(Evaluation {
            oracle_local_minor: market,
            spread_bps: spread,
            oracle_price: reading.price,
            oracle_timestamp: reading.timestamp,
        })
    }

    /// `evaluate`, then refuse when the spread is wider than `max_spread_bps`.
    pub fn check(
        env: Env,
        local: Symbol,
        usdc_amount: i128,
        candidate_local_minor: i128,
        max_spread_bps: i128,
    ) -> Result<Evaluation, Error> {
        let evaluation = Self::evaluate(env, local, usdc_amount, candidate_local_minor)?;
        if evaluation.spread_bps > max_spread_bps {
            return Err(Error::SpreadExceeded);
        }
        Ok(evaluation)
    }

    pub fn corridor(env: Env, local: Symbol) -> Option<Corridor> {
        env.storage().persistent().get(&Key::Corridor(local))
    }
}

#[cfg(test)]
mod test;
