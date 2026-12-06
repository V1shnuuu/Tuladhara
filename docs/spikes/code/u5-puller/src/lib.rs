#![no_std]
//! U5 probe: the wallet authorizes `pull`, and the same authorization must
//! cover the nested `token.transfer(from = wallet)` sub-invocation.
use soroban_sdk::{contract, contractimpl, token, Address, Env};

#[contract]
pub struct Puller;

#[contractimpl]
impl Puller {
    pub fn pull(env: Env, from: Address, token: Address, to: Address, amount: i128) {
        from.require_auth();
        token::Client::new(&env, &token).transfer(&from, &to, &amount);
    }
}
