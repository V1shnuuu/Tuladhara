#![no_std]
//! Test-only contracts. Never deployed.
//!
//! Escrow behaviour is tested against the real Trustless Work wasm
//! (`contracts/vendor`), so the only stand-in here is the oracle.

use landed_types::{PriceData, ReflectorAsset};
use soroban_sdk::{contract, contractimpl, contracttype, Env};

#[contracttype]
enum Key {
    Decimals,
    Resolution,
    Price(ReflectorAsset),
}

/// SEP-40 compatible oracle with settable readings.
#[contract]
pub struct MockReflector;

#[contractimpl]
impl MockReflector {
    pub fn __constructor(env: Env, decimals: u32, resolution: u32) {
        env.storage().instance().set(&Key::Decimals, &decimals);
        env.storage().instance().set(&Key::Resolution, &resolution);
    }

    pub fn set_price(env: Env, asset: ReflectorAsset, price: i128, timestamp: u64) {
        env.storage()
            .instance()
            .set(&Key::Price(asset), &PriceData { price, timestamp });
    }

    pub fn clear_price(env: Env, asset: ReflectorAsset) {
        env.storage().instance().remove(&Key::Price(asset));
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&Key::Decimals).unwrap()
    }

    pub fn resolution(env: Env) -> u32 {
        env.storage().instance().get(&Key::Resolution).unwrap()
    }

    pub fn lastprice(env: Env, asset: ReflectorAsset) -> Option<PriceData> {
        env.storage().instance().get(&Key::Price(asset))
    }
}
