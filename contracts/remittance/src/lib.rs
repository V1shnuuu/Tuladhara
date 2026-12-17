#![no_std]
//! The remittance state machine (spec section 3.3). It deploys one Trustless
//! Work escrow per remittance from a pinned wasm hash, holds the approver and
//! release-signer roles, and routes disputes through the escrow agent.

use landed_types::{
    DeliveryBasis, EscrowAgentClient, RateGuardClient, Receipt, ReceiptsClient, State, TTL_BUMP,
    TTL_THRESHOLD,
};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, map, vec, Address, BytesN,
    ContractExecutable, Env, Map,
    String, Symbol,
};

mod escrow {
    soroban_sdk::contractimport!(file = "../vendor/trustless_work_escrow.wasm");
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadState = 301,
    NotSender = 302,
    NotRecipient = 303,
    NotOperator = 304,
    NotArbiter = 305,
    QuoteExpired = 306,
    AmountOverCap = 307,
    AmountInvalid = 308,
    OrderAlreadyUsed = 309,
    PayWindowClosed = 310,
    PayWindowOpen = 311,
    ChallengeWindowOpen = 312,
    BelowGuarantee = 313,
    ResolutionMismatch = 314,
    NotFound = 315,
    Overflow = 316,
    DisputeWindowOpen = 317,
}

/// How long the arbiter has to resolve a dispute. After it, anyone may return the funds to the sender.
pub const ARBITER_WINDOW_SECS: u64 = 7 * 24 * 60 * 60;

/// Deployment configuration. Escrow `admin` and `platform` roles are given to
/// the receipts contract, which has no code path that calls an escrow, so no
/// key can alter an escrow after it is deployed (ADR-004).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub arbiter: Address,
    pub operator: Address,
    pub rate_guard: Address,
    pub receipts: Address,
    pub escrow_agent: Address,
    pub usdc: Address,
    pub escrow_wasm_hash: BytesN<32>,
    pub trustless_work_fee_to: Address,
    pub max_usdc_amount: i128,
    pub pay_window_secs: u64,
    pub challenge_window_secs: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Remittance {
    pub id: u64,
    pub sender: Address,
    pub recipient: Address,
    pub local: Symbol,
    pub usdc_amount: i128,
    pub quoted_local_minor: i128,
    pub max_spread_bps: i128,
    pub guaranteed_min_local_minor: i128,
    pub gaian_quote_id: String,
    pub oracle_local_open: i128,
    pub spread_open_bps: i128,
    pub state: State,
    pub escrow: Option<Address>,
    pub opened_at: u64,
    pub pay_deadline: u64,
    pub challenge_deadline: u64,
    pub gaian_order_id: Option<String>,
    pub paid_local_minor: i128,
    pub spread_paid_bps: i128,
    pub delivered_local_minor: i128,
    pub closed_at: u64,
}

#[contracttype]
enum Key {
    Config,
    Count,
    Remittance(u64),
    OrderUsed(String),
}

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_BUMP);
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&Key::Config).unwrap()
}

fn load(env: &Env, id: u64) -> Result<Remittance, Error> {
    env.storage().persistent().get(&Key::Remittance(id)).ok_or(Error::NotFound)
}

fn save(env: &Env, r: &Remittance) {
    let key = Key::Remittance(r.id);
    env.storage().persistent().set(&key, r);
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_BUMP);
    bump_instance(env);
}

fn expect_state(r: &Remittance, state: State) -> Result<(), Error> {
    if r.state == state {
        Ok(())
    } else {
        Err(Error::BadState)
    }
}

/// One event per state transition; each carries the remittance id as a topic
/// and the ledger time as data.
macro_rules! transition_events {
    ($($name:ident => $topic:literal),* $(,)?) => {
        $(
            #[contractevent(topics = [$topic], data_format = "single-value")]
            #[derive(Clone)]
            pub struct $name {
                #[topic]
                pub id: u64,
                pub at: u64,
            }
        )*
    };
}

transition_events! {
    Opened => "opened",
    EscrowReady => "escrow_ready",
    Funded => "funded",
    Paid => "paid",
    Delivered => "delivered",
    Disputed => "disputed",
    Finalized => "finalized",
    Resolved => "resolved",
    Refunded => "refunded",
}

fn escrow_of(r: &Remittance) -> Address {
    r.escrow.clone().unwrap()
}

fn salt_for(env: &Env, id: u64) -> BytesN<32> {
    let mut bytes = [0u8; 32];
    bytes[24..].copy_from_slice(&id.to_be_bytes());
    BytesN::from_array(env, &bytes)
}

/// The exact escrow configuration every remittance uses (ADR-004).
fn escrow_spec(env: &Env, cfg: &Config, r: &Remittance) -> escrow::Escrow {
    let this = env.current_contract_address();
    escrow::Escrow {
        engagement_id: String::from_str(env, "tuladhara"),
        title: String::from_str(env, "Tuladhara remittance"),
        description: String::from_str(env, "Released when delivery is attested or goes unchallenged."),
        roles: escrow::Roles {
            approvers: vec![env, this.clone()],
            service_providers: vec![env, cfg.operator.clone()],
            platform: cfg.receipts.clone(),
            release_signers: vec![env, this],
            dispute_resolvers: vec![env, cfg.escrow_agent.clone()],
            receiver: cfg.operator.clone(),
            admin: cfg.receipts.clone(),
            observers: vec![env],
        },
        amount: r.usdc_amount,
        platform_fee: 0,
        milestones: vec![
            env,
            escrow::Milestone {
                description: String::from_str(env, "Delivery to recipient"),
                status: String::from_str(env, "pending"),
                evidence: String::from_str(env, ""),
                approvals: escrow::MilestoneApprovals {
                    target: 1,
                    approval_count: 0,
                    approved_by: vec![env],
                },
            },
        ],
        dispute: escrow::Dispute {
            is_disputed: false,
            reason: String::from_str(env, ""),
            resolved: false,
        },
        released: false,
        trustline: escrow::Trustline { address: cfg.usdc.clone() },
        receiver_memo: 0,
    }
}

fn record_receipt(env: &Env, cfg: &Config, r: &Remittance, basis: DeliveryBasis) {
    ReceiptsClient::new(env, &cfg.receipts).record(&Receipt {
        id: r.id,
        local: r.local.clone(),
        usdc_amount: r.usdc_amount,
        oracle_local_open: r.oracle_local_open,
        quoted_local_minor: r.quoted_local_minor,
        paid_local_minor: r.paid_local_minor,
        delivered_local_minor: r.delivered_local_minor,
        spread_open_bps: r.spread_open_bps,
        spread_paid_bps: r.spread_paid_bps,
        basis,
        finalized_at: env.ledger().timestamp(),
    });
}

fn release_to_operator(env: &Env, cfg: &Config, r: &Remittance) {
    escrow::Client::new(env, &escrow_of(r)).approve_and_release_milestones(
        &env.current_contract_address(),
        &cfg.trustless_work_fee_to,
        &vec![env, 0u32],
    );
}

fn open_dispute(env: &Env, r: &Remittance, reason: &str) {
    escrow::Client::new(env, &escrow_of(r))
        .dispute_escrow(&env.current_contract_address(), &String::from_str(env, reason));
}

#[contract]
pub struct RemittanceContract;

#[contractimpl]
impl RemittanceContract {
    pub fn __constructor(env: Env, config: Config) {
        env.storage().instance().set(&Key::Config, &config);
        env.storage().instance().set(&Key::Count, &0u64);
        bump_instance(&env);
    }

    #[allow(clippy::too_many_arguments)]
    pub fn open(
        env: Env,
        sender: Address,
        recipient: Address,
        local: Symbol,
        usdc_amount: i128,
        quoted_local_minor: i128,
        max_spread_bps: i128,
        guaranteed_min_local_minor: i128,
        quote_expires_at: u64,
        gaian_quote_id: String,
    ) -> Result<u64, Error> {
        sender.require_auth();
        let cfg = config(&env);
        let now = env.ledger().timestamp();
        if now > quote_expires_at {
            return Err(Error::QuoteExpired);
        }
        if usdc_amount <= 0 || guaranteed_min_local_minor < 0 || max_spread_bps < 0 {
            return Err(Error::AmountInvalid);
        }
        if usdc_amount > cfg.max_usdc_amount {
            return Err(Error::AmountOverCap);
        }
        if quoted_local_minor < guaranteed_min_local_minor {
            return Err(Error::BelowGuarantee);
        }
        let evaluation = RateGuardClient::new(&env, &cfg.rate_guard).check(
            &local,
            &usdc_amount,
            &quoted_local_minor,
            &max_spread_bps,
        );

        let id: u64 = env.storage().instance().get::<_, u64>(&Key::Count).unwrap() + 1;
        env.storage().instance().set(&Key::Count, &id);
        let r = Remittance {
            id,
            sender,
            recipient,
            local,
            usdc_amount,
            quoted_local_minor,
            max_spread_bps,
            guaranteed_min_local_minor,
            gaian_quote_id,
            oracle_local_open: evaluation.oracle_local_minor,
            spread_open_bps: evaluation.spread_bps,
            state: State::Opened,
            escrow: None,
            opened_at: now,
            pay_deadline: 0,
            challenge_deadline: 0,
            gaian_order_id: None,
            paid_local_minor: 0,
            spread_paid_bps: 0,
            delivered_local_minor: 0,
            closed_at: 0,
        };
        save(&env, &r);
        Opened { id, at: now }.publish(&env);
        Ok(id)
    }

    /// Deploy this remittance's escrow from the pinned Trustless Work wasm
    /// and initialize it with the fixed role layout.
    pub fn attach_escrow(env: Env, operator: Address, id: u64) -> Result<Address, Error> {
        let cfg = config(&env);
        if operator != cfg.operator {
            return Err(Error::NotOperator);
        }
        operator.require_auth();
        let mut r = load(&env, id)?;
        expect_state(&r, State::Opened)?;

        let this = env.current_contract_address();
        let address = env
            .deployer()
            .with_current_contract(salt_for(&env, id))
            .deploy_contract(
                ContractExecutable::Wasm(cfg.escrow_wasm_hash.clone()),
                (this, cfg.escrow_wasm_hash.clone()),
            );
        escrow::Client::new(&env, &address).initialize_escrow(&escrow_spec(&env, &cfg, &r));

        r.escrow = Some(address.clone());
        r.state = State::EscrowReady;
        save(&env, &r);
        EscrowReady { id, at: env.ledger().timestamp() }.publish(&env);
        Ok(address)
    }

    /// Sender moves exactly `usdc_amount` into the escrow; starts the pay window.
    pub fn fund(env: Env, sender: Address, id: u64) -> Result<(), Error> {
        let cfg = config(&env);
        let mut r = load(&env, id)?;
        if sender != r.sender {
            return Err(Error::NotSender);
        }
        sender.require_auth();
        expect_state(&r, State::EscrowReady)?;

        escrow::Client::new(&env, &escrow_of(&r)).fund_escrow(
            &sender,
            &escrow_spec(&env, &cfg, &r),
            &r.usdc_amount,
        );

        r.pay_deadline = env
            .ledger()
            .timestamp()
            .checked_add(cfg.pay_window_secs)
            .ok_or(Error::Overflow)?;
        r.state = State::Funded;
        save(&env, &r);
        Funded { id, at: env.ledger().timestamp() }.publish(&env);
        Ok(())
    }

    /// Operator reports the fiat payout. The paid amount is re-checked against
    /// the oracle at payment time; the order id is recorded as escrow evidence.
    pub fn mark_paid(
        env: Env,
        operator: Address,
        id: u64,
        gaian_order_id: String,
        paid_local_minor: i128,
    ) -> Result<(), Error> {
        let cfg = config(&env);
        if operator != cfg.operator {
            return Err(Error::NotOperator);
        }
        operator.require_auth();
        let mut r = load(&env, id)?;
        expect_state(&r, State::Funded)?;
        let now = env.ledger().timestamp();
        if now > r.pay_deadline {
            return Err(Error::PayWindowClosed);
        }
        let order_key = Key::OrderUsed(gaian_order_id.clone());
        if env.storage().persistent().has(&order_key) {
            return Err(Error::OrderAlreadyUsed);
        }
        if paid_local_minor < r.guaranteed_min_local_minor {
            return Err(Error::BelowGuarantee);
        }
        let evaluation = RateGuardClient::new(&env, &cfg.rate_guard).check(
            &r.local,
            &r.usdc_amount,
            &paid_local_minor,
            &r.max_spread_bps,
        );

        escrow::Client::new(&env, &escrow_of(&r)).change_milestone_status(
            &vec![
                &env,
                escrow::MilestoneStatusUpdate {
                    milestone_index: 0,
                    new_status: String::from_str(&env, "paid"),
                    new_evidence: Some(gaian_order_id.clone()),
                },
            ],
            &operator,
        );

        env.storage().persistent().set(&order_key, &id);
        env.storage().persistent().extend_ttl(&order_key, TTL_THRESHOLD, TTL_BUMP);
        r.gaian_order_id = Some(gaian_order_id);
        r.paid_local_minor = paid_local_minor;
        r.spread_paid_bps = evaluation.spread_bps;
        r.challenge_deadline = now.checked_add(cfg.challenge_window_secs).ok_or(Error::Overflow)?;
        r.state = State::Paid;
        save(&env, &r);
        Paid { id, at: now }.publish(&env);
        Ok(())
    }

    /// Recipient states what arrived. At or above the guarantee: Delivered.
    /// Below: the escrow goes to dispute.
    pub fn attest_delivery(
        env: Env,
        recipient: Address,
        id: u64,
        delivered_local_minor: i128,
    ) -> Result<(), Error> {
        let mut r = load(&env, id)?;
        if recipient != r.recipient {
            return Err(Error::NotRecipient);
        }
        recipient.require_auth();
        expect_state(&r, State::Paid)?;
        if delivered_local_minor < 0 {
            return Err(Error::AmountInvalid);
        }
        r.delivered_local_minor = delivered_local_minor;
        if delivered_local_minor >= r.guaranteed_min_local_minor {
            r.state = State::Delivered;
            save(&env, &r);
            Delivered { id, at: env.ledger().timestamp() }.publish(&env);
        } else {
            open_dispute(&env, &r, "Recipient reported a shortfall");
            // Once disputed, `challenge_deadline` is the arbiter's deadline (see `refund_disputed`).
            r.challenge_deadline = env
                .ledger()
                .timestamp()
                .checked_add(ARBITER_WINDOW_SECS)
                .ok_or(Error::Overflow)?;
            r.state = State::Disputed;
            save(&env, &r);
            Disputed { id, at: env.ledger().timestamp() }.publish(&env);
        }
        Ok(())
    }

    /// Release escrow to the operator after attested delivery; write the receipt.
    pub fn finalize(env: Env, id: u64) -> Result<(), Error> {
        let cfg = config(&env);
        let mut r = load(&env, id)?;
        expect_state(&r, State::Delivered)?;
        release_to_operator(&env, &cfg, &r);
        r.state = State::Finalized;
        r.closed_at = env.ledger().timestamp();
        save(&env, &r);
        record_receipt(&env, &cfg, &r, DeliveryBasis::Recipient);
        Finalized { id, at: r.closed_at }.publish(&env);
        Ok(())
    }

    /// Release optimistically once the challenge window passes in silence.
    pub fn finalize_unchallenged(env: Env, id: u64) -> Result<(), Error> {
        let cfg = config(&env);
        let mut r = load(&env, id)?;
        expect_state(&r, State::Paid)?;
        if env.ledger().timestamp() <= r.challenge_deadline {
            return Err(Error::ChallengeWindowOpen);
        }
        release_to_operator(&env, &cfg, &r);
        r.state = State::Finalized;
        r.closed_at = env.ledger().timestamp();
        save(&env, &r);
        record_receipt(&env, &cfg, &r, DeliveryBasis::Optimistic);
        Finalized { id, at: r.closed_at }.publish(&env);
        Ok(())
    }

    /// Anyone may return the sender's funds once the pay window has closed
    /// without a payout.
    pub fn refund_unpaid(env: Env, id: u64) -> Result<(), Error> {
        let cfg = config(&env);
        let mut r = load(&env, id)?;
        expect_state(&r, State::Funded)?;
        if env.ledger().timestamp() <= r.pay_deadline {
            return Err(Error::PayWindowOpen);
        }
        open_dispute(&env, &r, "Payout window closed");
        EscrowAgentClient::new(&env, &cfg.escrow_agent).resolve(
            &escrow_of(&r),
            &cfg.trustless_work_fee_to,
            &map![&env, (r.sender.clone(), r.usdc_amount)],
        );
        r.state = State::Refunded;
        r.closed_at = env.ledger().timestamp();
        save(&env, &r);
        Refunded { id, at: r.closed_at }.publish(&env);
        Ok(())
    }

    /// Anyone may return the sender's funds when the arbiter has not resolved a dispute in time,
    /// so a missing arbiter cannot lock them.
    pub fn refund_disputed(env: Env, id: u64) -> Result<(), Error> {
        let cfg = config(&env);
        let mut r = load(&env, id)?;
        expect_state(&r, State::Disputed)?;
        if env.ledger().timestamp() <= r.challenge_deadline {
            return Err(Error::DisputeWindowOpen);
        }
        EscrowAgentClient::new(&env, &cfg.escrow_agent).resolve(
            &escrow_of(&r),
            &cfg.trustless_work_fee_to,
            &map![&env, (r.sender.clone(), r.usdc_amount)],
        );
        r.state = State::Refunded;
        r.closed_at = env.ledger().timestamp();
        save(&env, &r);
        Refunded { id, at: r.closed_at }.publish(&env);
        Ok(())
    }

    /// Arbiter splits a disputed escrow between sender and operator.
    pub fn resolve(
        env: Env,
        arbiter: Address,
        id: u64,
        to_sender: i128,
        to_operator: i128,
    ) -> Result<(), Error> {
        let cfg = config(&env);
        if arbiter != cfg.arbiter {
            return Err(Error::NotArbiter);
        }
        arbiter.require_auth();
        let mut r = load(&env, id)?;
        expect_state(&r, State::Disputed)?;
        if to_sender < 0
            || to_operator < 0
            || to_sender.checked_add(to_operator).ok_or(Error::Overflow)? != r.usdc_amount
        {
            return Err(Error::ResolutionMismatch);
        }
        let mut distributions: Map<Address, i128> = Map::new(&env);
        if to_sender > 0 {
            distributions.set(r.sender.clone(), to_sender);
        }
        if to_operator > 0 {
            distributions.set(cfg.operator.clone(), to_operator);
        }
        EscrowAgentClient::new(&env, &cfg.escrow_agent).resolve(
            &escrow_of(&r),
            &cfg.trustless_work_fee_to,
            &distributions,
        );
        r.state = State::Resolved;
        r.closed_at = env.ledger().timestamp();
        save(&env, &r);
        record_receipt(&env, &cfg, &r, DeliveryBasis::Arbiter);
        Resolved { id, at: r.closed_at }.publish(&env);
        Ok(())
    }

    pub fn get(env: Env, id: u64) -> Result<Remittance, Error> {
        load(&env, id)
    }

    pub fn count(env: Env) -> u64 {
        env.storage().instance().get(&Key::Count).unwrap()
    }

    pub fn config(env: Env) -> Config {
        config(&env)
    }
}

#[cfg(test)]
mod test;
