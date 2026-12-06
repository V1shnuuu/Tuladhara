#![no_std]
//! Holds the Trustless Work dispute-resolver role for every Tuladhara escrow.
//! The escrow forbids the resolver from also being approver or release signer
//! (U4), so this role lives here and obeys only the remittance contract.

use landed_types::{TTL_BUMP, TTL_THRESHOLD};
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Env, Map};

mod escrow {
    soroban_sdk::contractimport!(file = "../vendor/trustless_work_escrow.wasm");
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotAdmin = 401,
    AlreadyBound = 402,
    NotBound = 403,
}

#[contracttype]
enum Key {
    Admin,
    Remittance,
}

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_BUMP);
}

#[contract]
pub struct EscrowAgent;

#[contractimpl]
impl EscrowAgent {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
        bump_instance(&env);
    }

    /// Bind the remittance contract this agent obeys. Callable once.
    pub fn bind(env: Env, admin: Address, remittance: Address) -> Result<(), Error> {
        let stored: Address = env.storage().instance().get(&Key::Admin).unwrap();
        if admin != stored {
            return Err(Error::NotAdmin);
        }
        admin.require_auth();
        if env.storage().instance().has(&Key::Remittance) {
            return Err(Error::AlreadyBound);
        }
        env.storage().instance().set(&Key::Remittance, &remittance);
        bump_instance(&env);
        Ok(())
    }

    /// Resolve a disputed escrow with the given distribution. Only the bound
    /// remittance contract may call this.
    pub fn resolve(
        env: Env,
        escrow: Address,
        trustless_work_fee_to: Address,
        distributions: Map<Address, i128>,
    ) -> Result<(), Error> {
        let remittance: Address =
            env.storage().instance().get(&Key::Remittance).ok_or(Error::NotBound)?;
        remittance.require_auth();
        escrow::Client::new(&env, &escrow).resolve_dispute(
            &env.current_contract_address(),
            &trustless_work_fee_to,
            &distributions,
        );
        bump_instance(&env);
        Ok(())
    }

    pub fn remittance(env: Env) -> Option<Address> {
        env.storage().instance().get(&Key::Remittance)
    }
}

#[cfg(test)]
mod test;
