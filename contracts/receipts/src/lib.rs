#![no_std]
//! Records finalized remittances and aggregates per-corridor stats. Contract
//! storage is the source of truth; no external indexer (ADR-008).

use landed_types::{CorridorStats, Receipt, TTL_BUMP, TTL_THRESHOLD};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, Env, Symbol, Vec,
};

pub const RING_CAPACITY: u32 = 50;

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotAdmin = 201,
    WriterAlreadySet = 202,
    WriterNotSet = 203,
    DuplicateReceipt = 204,
    NotFound = 205,
    Overflow = 206,
}

#[contracttype]
enum Key {
    Admin,
    Writer,
    Receipt(u64),
    Stats(Symbol),
    Recent(Symbol),
}

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_BUMP);
}

fn bump(env: &Env, key: &Key) {
    env.storage().persistent().extend_ttl(key, TTL_THRESHOLD, TTL_BUMP);
}

#[contractevent(topics = ["receipt"], data_format = "single-value")]
#[derive(Clone)]
pub struct Recorded {
    #[topic]
    pub id: u64,
    pub local: Symbol,
}

fn empty_stats() -> CorridorStats {
    CorridorStats { count: 0, total_usdc: 0, spread_weighted_sum: 0 }
}

#[contract]
pub struct Receipts;

#[contractimpl]
impl Receipts {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
        bump_instance(&env);
    }

    /// Bind the only address allowed to write receipts. Callable once.
    pub fn set_writer(env: Env, admin: Address, writer: Address) -> Result<(), Error> {
        let stored: Address = env.storage().instance().get(&Key::Admin).unwrap();
        if admin != stored {
            return Err(Error::NotAdmin);
        }
        admin.require_auth();
        if env.storage().instance().has(&Key::Writer) {
            return Err(Error::WriterAlreadySet);
        }
        env.storage().instance().set(&Key::Writer, &writer);
        bump_instance(&env);
        Ok(())
    }

    pub fn record(env: Env, receipt: Receipt) -> Result<(), Error> {
        let writer: Address = env.storage().instance().get(&Key::Writer).ok_or(Error::WriterNotSet)?;
        writer.require_auth();

        let receipt_key = Key::Receipt(receipt.id);
        if env.storage().persistent().has(&receipt_key) {
            return Err(Error::DuplicateReceipt);
        }

        let stats_key = Key::Stats(receipt.local.clone());
        let mut stats: CorridorStats =
            env.storage().persistent().get(&stats_key).unwrap_or_else(empty_stats);
        let weighted = receipt
            .spread_paid_bps
            .checked_mul(receipt.usdc_amount)
            .ok_or(Error::Overflow)?;
        stats.count = stats.count.checked_add(1).ok_or(Error::Overflow)?;
        stats.total_usdc = stats.total_usdc.checked_add(receipt.usdc_amount).ok_or(Error::Overflow)?;
        stats.spread_weighted_sum =
            stats.spread_weighted_sum.checked_add(weighted).ok_or(Error::Overflow)?;

        let recent_key = Key::Recent(receipt.local.clone());
        let mut recent: Vec<u64> =
            env.storage().persistent().get(&recent_key).unwrap_or_else(|| Vec::new(&env));
        if recent.len() == RING_CAPACITY {
            recent.pop_front();
        }
        recent.push_back(receipt.id);

        env.storage().persistent().set(&receipt_key, &receipt);
        env.storage().persistent().set(&stats_key, &stats);
        env.storage().persistent().set(&recent_key, &recent);
        bump(&env, &receipt_key);
        bump(&env, &stats_key);
        bump(&env, &recent_key);
        bump_instance(&env);

        Recorded { id: receipt.id, local: receipt.local }.publish(&env);
        Ok(())
    }

    pub fn get(env: Env, id: u64) -> Result<Receipt, Error> {
        env.storage().persistent().get(&Key::Receipt(id)).ok_or(Error::NotFound)
    }

    pub fn stats(env: Env, local: Symbol) -> CorridorStats {
        env.storage().persistent().get(&Key::Stats(local)).unwrap_or_else(empty_stats)
    }

    /// Ids of the most recent receipts for a corridor, oldest first (max 50).
    pub fn recent(env: Env, local: Symbol) -> Vec<u64> {
        env.storage().persistent().get(&Key::Recent(local)).unwrap_or_else(|| Vec::new(&env))
    }
}

#[cfg(test)]
mod test;
