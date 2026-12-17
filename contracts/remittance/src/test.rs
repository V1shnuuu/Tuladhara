//! Remittance state machine tests. Escrow calls run against the real
//! Trustless Work wasm; USDC is a real Stellar Asset Contract.
extern crate std;

use super::*;
use escrow_agent::{EscrowAgent, EscrowAgentClient as AgentClient};
use landed_types::ReflectorAsset;
use rate_guard::{RateGuard, RateGuardClient as GuardClient};
use receipts::{Receipts, ReceiptsClient as StoreClient};
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::InvokeError;
use test_support::{MockReflector, MockReflectorClient};

const T0: u64 = 1_796_580_900;
const THB_PRICE: i128 = 2_936_410_848_511;
const USDC_50: i128 = 500_000_000; // 50 USDC, the demo cap
const MARKET_50: i128 = 170_276; // golden vector: 50 USDC in THB satang
const QUOTED: i128 = 169_250; // 61 bps under market
const MIN: i128 = 168_000;
const MAX_SPREAD: i128 = 100;
const PAY_WINDOW: u64 = 600;
const CHALLENGE_WINDOW: u64 = 120;
const RATE_GUARD_SPREAD_EXCEEDED: u32 = 106;

struct World<'a> {
    env: Env,
    sender: Address,
    recipient: Address,
    operator: Address,
    arbiter: Address,
    fee_to: Address,
    usdc: TokenClient<'a>,
    oracle: MockReflectorClient<'a>,
    store: StoreClient<'a>,
    remit: RemittanceContractClient<'a>,
}

impl<'a> World<'a> {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.cost_estimate().budget().reset_unlimited();
        env.ledger().set_timestamp(T0);

        let admin = Address::generate(&env);
        let sender = Address::generate(&env);
        let recipient = Address::generate(&env);
        let operator = Address::generate(&env);
        let arbiter = Address::generate(&env);
        let fee_to = Address::generate(&env);

        let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let usdc_id = sac.address();
        StellarAssetClient::new(&env, &usdc_id).mint(&sender, &(10 * USDC_50));

        let oracle_id = env.register(MockReflector, (14u32, 300u32));
        let oracle = MockReflectorClient::new(&env, &oracle_id);
        let guard_id = env.register(RateGuard, (admin.clone(), oracle_id, 600u64));
        GuardClient::new(&env, &guard_id).set_corridor(&admin, &Symbol::new(&env, "THB"), &2, &true);

        let store_id = env.register(Receipts, (admin.clone(),));
        let agent_id = env.register(EscrowAgent, (admin.clone(),));
        let wasm_hash = env.deployer().upload_contract_wasm(escrow::WASM);

        let cfg = Config {
            arbiter: arbiter.clone(),
            operator: operator.clone(),
            rate_guard: guard_id,
            receipts: store_id.clone(),
            escrow_agent: agent_id.clone(),
            usdc: usdc_id.clone(),
            escrow_wasm_hash: wasm_hash,
            trustless_work_fee_to: fee_to.clone(),
            max_usdc_amount: USDC_50,
            pay_window_secs: PAY_WINDOW,
            challenge_window_secs: CHALLENGE_WINDOW,
        };
        let remit_id = env.register(RemittanceContract, (cfg,));
        let store = StoreClient::new(&env, &store_id);
        store.set_writer(&admin, &remit_id);
        AgentClient::new(&env, &agent_id).bind(&admin, &remit_id);

        let w = World {
            usdc: TokenClient::new(&env, &usdc_id),
            oracle,
            store,
            remit: RemittanceContractClient::new(&env, &remit_id),
            env,
            sender,
            recipient,
            operator,
            arbiter,
            fee_to,
        };
        w.price(THB_PRICE);
        w
    }

    fn thb(&self) -> Symbol {
        Symbol::new(&self.env, "THB")
    }

    fn price(&self, price: i128) {
        let now = self.env.ledger().timestamp();
        self.oracle.set_price(&ReflectorAsset::Other(self.thb()), &price, &now);
    }

    fn advance(&self, secs: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + secs);
        self.price(THB_PRICE);
    }

    fn quote_id(&self) -> String {
        String::from_str(&self.env, "q-1")
    }

    fn order(&self, s: &str) -> String {
        String::from_str(&self.env, s)
    }

    fn open(&self) -> u64 {
        self.remit.open(
            &self.sender,
            &self.recipient,
            &self.thb(),
            &USDC_50,
            &QUOTED,
            &MAX_SPREAD,
            &MIN,
            &(T0 + 60),
            &self.quote_id(),
        )
    }

    fn try_open_with(
        &self,
        amount: i128,
        quoted: i128,
        max_spread: i128,
        min: i128,
        expires: u64,
    ) -> Result<Result<u64, soroban_sdk::Error>, Result<Error, InvokeError>> {
        self.remit.try_open(
            &self.sender,
            &self.recipient,
            &self.thb(),
            &amount,
            &quoted,
            &max_spread,
            &min,
            &expires,
            &self.quote_id(),
        )
    }

    fn funded(&self) -> u64 {
        let id = self.open();
        self.remit.attach_escrow(&self.operator, &id);
        self.remit.fund(&self.sender, &id);
        id
    }

    fn paid(&self, order: &str) -> u64 {
        let id = self.funded();
        self.remit.mark_paid(&self.operator, &id, &self.order(order), &QUOTED);
        id
    }

    fn state(&self, id: u64) -> State {
        self.remit.get(&id).state
    }

    fn escrow(&self, id: u64) -> escrow::Client<'_> {
        escrow::Client::new(&self.env, &self.remit.get(&id).escrow.unwrap())
    }

    /// Sum of every balance USDC can sit in during these tests.
    fn usdc_total(&self, id: u64) -> i128 {
        let escrow_addr = self.remit.get(&id).escrow.unwrap();
        self.usdc.balance(&self.sender)
            + self.usdc.balance(&self.operator)
            + self.usdc.balance(&self.fee_to)
            + self.usdc.balance(&escrow_addr)
    }
}

fn fee(amount: i128) -> i128 {
    amount * 30 / 10_000
}

// ---------------------------------------------------------------- happy paths

#[test]
fn happy_path_delivered_and_finalized() {
    let w = World::new();
    let id = w.open();
    let r = w.remit.get(&id);
    assert_eq!(r.state, State::Opened);
    assert_eq!(r.oracle_local_open, MARKET_50);
    assert_eq!(r.spread_open_bps, 61);

    let escrow_addr = w.remit.attach_escrow(&w.operator, &id);
    assert_eq!(w.state(id), State::EscrowReady);

    w.remit.fund(&w.sender, &id);
    assert_eq!(w.state(id), State::Funded);
    assert_eq!(w.usdc.balance(&escrow_addr), USDC_50);
    assert_eq!(w.remit.get(&id).pay_deadline, T0 + PAY_WINDOW);

    w.advance(30);
    w.remit.mark_paid(&w.operator, &id, &w.order("order-1"), &QUOTED);
    let r = w.remit.get(&id);
    assert_eq!(r.state, State::Paid);
    assert_eq!(r.spread_paid_bps, 61);
    assert_eq!(r.challenge_deadline, T0 + 30 + CHALLENGE_WINDOW);
    let milestone = w.escrow(id).get_escrow().milestones.get(0).unwrap();
    assert_eq!(milestone.status, String::from_str(&w.env, "paid"));
    assert_eq!(milestone.evidence, w.order("order-1"));

    w.remit.attest_delivery(&w.recipient, &id, &QUOTED);
    assert_eq!(w.state(id), State::Delivered);

    let before = w.usdc_total(id);
    w.remit.finalize(&id);
    assert_eq!(w.state(id), State::Finalized);
    assert_eq!(w.usdc.balance(&escrow_addr), 0);
    assert_eq!(w.usdc.balance(&w.fee_to), fee(USDC_50));
    assert_eq!(w.usdc.balance(&w.operator), USDC_50 - fee(USDC_50));
    assert_eq!(w.usdc_total(id), before);

    let receipt = w.store.get(&id);
    assert_eq!(receipt.basis, DeliveryBasis::Recipient);
    assert_eq!(receipt.delivered_local_minor, QUOTED);
    assert_eq!(receipt.paid_local_minor, QUOTED);
    assert_eq!(w.store.stats(&w.thb()).count, 1);
    assert_eq!(w.store.recent(&w.thb()).len(), 1);
}

#[test]
fn escrow_is_deployed_with_the_fixed_role_layout() {
    let w = World::new();
    let id = w.open();
    w.remit.attach_escrow(&w.operator, &id);
    let e = w.escrow(id).get_escrow();
    let cfg = w.remit.config();
    let this = w.remit.address.clone();
    assert_eq!(e.roles.approvers, vec![&w.env, this.clone()]);
    assert_eq!(e.roles.release_signers, vec![&w.env, this]);
    assert_eq!(e.roles.dispute_resolvers, vec![&w.env, cfg.escrow_agent]);
    assert_eq!(e.roles.service_providers, vec![&w.env, w.operator.clone()]);
    assert_eq!(e.roles.receiver, w.operator);
    assert_eq!(e.roles.admin, cfg.receipts.clone());
    assert_eq!(e.roles.platform, cfg.receipts);
    assert_eq!(e.amount, USDC_50);
    assert_eq!(e.platform_fee, 0);
    assert_eq!(e.trustline.address, cfg.usdc);
    assert_eq!(e.milestones.len(), 1);
}

#[test]
fn unchallenged_payment_finalizes_optimistically() {
    let w = World::new();
    let id = w.paid("order-1");
    assert_eq!(w.remit.try_finalize_unchallenged(&id), Err(Ok(Error::ChallengeWindowOpen)));
    w.advance(CHALLENGE_WINDOW);
    assert_eq!(w.remit.try_finalize_unchallenged(&id), Err(Ok(Error::ChallengeWindowOpen)));
    w.advance(1);
    w.remit.finalize_unchallenged(&id);
    assert_eq!(w.state(id), State::Finalized);
    let receipt = w.store.get(&id);
    assert_eq!(receipt.basis, DeliveryBasis::Optimistic);
    assert_eq!(receipt.delivered_local_minor, 0);
    assert_eq!(w.usdc.balance(&w.operator), USDC_50 - fee(USDC_50));
}

#[test]
fn refund_after_pay_window_returns_funds_to_sender() {
    let w = World::new();
    let start = w.usdc.balance(&w.sender);
    let id = w.funded();
    assert_eq!(w.remit.try_refund_unpaid(&id), Err(Ok(Error::PayWindowOpen)));
    w.advance(PAY_WINDOW + 1);
    let before = w.usdc_total(id);
    w.remit.refund_unpaid(&id);
    assert_eq!(w.state(id), State::Refunded);
    assert_eq!(w.usdc.balance(&w.sender), start - fee(USDC_50));
    assert_eq!(w.usdc.balance(&w.fee_to), fee(USDC_50));
    assert_eq!(w.usdc_total(id), before);
    assert_eq!(w.store.try_get(&id), Err(Ok(receipts::Error::NotFound)));
}

#[test]
fn shortfall_dispute_resolved_by_arbiter() {
    let w = World::new();
    let id = w.paid("order-1");
    w.remit.attest_delivery(&w.recipient, &id, &(MIN - 1));
    assert_eq!(w.state(id), State::Disputed);
    assert!(w.escrow(id).get_escrow().dispute.is_disputed);

    let to_sender = 100_000_000;
    let to_operator = USDC_50 - to_sender;
    let before = w.usdc_total(id);
    let sender_before = w.usdc.balance(&w.sender);
    w.remit.resolve(&w.arbiter, &id, &to_sender, &to_operator);
    assert_eq!(w.state(id), State::Resolved);
    assert_eq!(w.store.get(&id).basis, DeliveryBasis::Arbiter);
    assert_eq!(w.store.get(&id).delivered_local_minor, MIN - 1);
    assert_eq!(w.usdc.balance(&w.fee_to), fee(USDC_50));
    let received = w.usdc.balance(&w.sender) - sender_before + w.usdc.balance(&w.operator);
    assert_eq!(received, USDC_50 - fee(USDC_50));
    assert_eq!(w.usdc_total(id), before);
}

#[test]
fn silent_arbiter_cannot_lock_a_dispute() {
    let w = World::new();
    let start = w.usdc.balance(&w.sender);
    let id = w.paid("order-1");
    w.remit.attest_delivery(&w.recipient, &id, &0);
    assert_eq!(w.remit.get(&id).challenge_deadline, T0 + ARBITER_WINDOW_SECS);
    w.advance(ARBITER_WINDOW_SECS);
    assert_eq!(w.remit.try_refund_disputed(&id), Err(Ok(Error::DisputeWindowOpen)));
    w.advance(1);
    w.remit.refund_disputed(&id);
    assert_eq!(w.state(id), State::Refunded);
    assert_eq!(w.usdc.balance(&w.sender), start - fee(USDC_50));
    assert_eq!(w.usdc.balance(&w.operator), 0);
    assert_eq!(w.remit.try_resolve(&w.arbiter, &id, &USDC_50, &0), Err(Ok(Error::BadState)));
}

#[test]
fn arbiter_may_return_everything_to_the_sender() {
    let w = World::new();
    let id = w.paid("order-1");
    w.remit.attest_delivery(&w.recipient, &id, &0);
    w.remit.resolve(&w.arbiter, &id, &USDC_50, &0);
    assert_eq!(w.state(id), State::Resolved);
    assert_eq!(w.usdc.balance(&w.operator), 0);
}

// ---------------------------------------------------------------- open guards

#[test]
fn open_with_expired_quote() {
    let w = World::new();
    assert_eq!(w.try_open_with(USDC_50, QUOTED, MAX_SPREAD, MIN, T0 - 1), Err(Ok(Error::QuoteExpired)));
}

#[test]
fn open_below_guarantee() {
    let w = World::new();
    assert_eq!(
        w.try_open_with(USDC_50, QUOTED, MAX_SPREAD, QUOTED + 1, T0 + 60),
        Err(Ok(Error::BelowGuarantee))
    );
}

#[test]
fn open_over_spread_is_refused_by_rate_guard() {
    let w = World::new();
    assert_eq!(
        w.try_open_with(USDC_50, QUOTED, 60, MIN, T0 + 60),
        Err(Err(InvokeError::Contract(RATE_GUARD_SPREAD_EXCEEDED)))
    );
    assert_eq!(w.remit.count(), 0);
}

#[test]
fn open_over_cap() {
    let w = World::new();
    assert_eq!(
        w.try_open_with(USDC_50 + 1, QUOTED, MAX_SPREAD, MIN, T0 + 60),
        Err(Ok(Error::AmountOverCap))
    );
}

#[test]
fn open_with_invalid_amounts() {
    let w = World::new();
    assert_eq!(w.try_open_with(0, QUOTED, MAX_SPREAD, MIN, T0 + 60), Err(Ok(Error::AmountInvalid)));
    assert_eq!(w.try_open_with(USDC_50, QUOTED, -1, MIN, T0 + 60), Err(Ok(Error::AmountInvalid)));
    assert_eq!(w.try_open_with(USDC_50, QUOTED, MAX_SPREAD, -1, T0 + 60), Err(Ok(Error::AmountInvalid)));
}

// ---------------------------------------------------------------- actor checks

#[test]
fn attach_by_non_operator() {
    let w = World::new();
    let id = w.open();
    assert_eq!(w.remit.try_attach_escrow(&w.sender, &id), Err(Ok(Error::NotOperator)));
}

#[test]
fn fund_by_non_sender() {
    let w = World::new();
    let id = w.open();
    w.remit.attach_escrow(&w.operator, &id);
    assert_eq!(w.remit.try_fund(&w.recipient, &id), Err(Ok(Error::NotSender)));
}

#[test]
fn mark_paid_by_non_operator() {
    let w = World::new();
    let id = w.funded();
    assert_eq!(
        w.remit.try_mark_paid(&w.sender, &id, &w.order("o"), &QUOTED),
        Err(Ok(Error::NotOperator))
    );
}

#[test]
fn attest_by_non_recipient() {
    let w = World::new();
    let id = w.paid("order-1");
    assert_eq!(w.remit.try_attest_delivery(&w.sender, &id, &QUOTED), Err(Ok(Error::NotRecipient)));
}

#[test]
fn resolve_by_non_arbiter() {
    let w = World::new();
    let id = w.paid("order-1");
    w.remit.attest_delivery(&w.recipient, &id, &0);
    assert_eq!(w.remit.try_resolve(&w.operator, &id, &USDC_50, &0), Err(Ok(Error::NotArbiter)));
}

#[test]
fn resolve_with_wrong_sum() {
    let w = World::new();
    let id = w.paid("order-1");
    w.remit.attest_delivery(&w.recipient, &id, &0);
    assert_eq!(w.remit.try_resolve(&w.arbiter, &id, &USDC_50, &1), Err(Ok(Error::ResolutionMismatch)));
    assert_eq!(w.remit.try_resolve(&w.arbiter, &id, &(USDC_50 + 1), &-1), Err(Ok(Error::ResolutionMismatch)));
    assert_eq!(w.remit.try_resolve(&w.arbiter, &id, &0, &0), Err(Ok(Error::ResolutionMismatch)));
}

#[test]
fn unknown_id() {
    let w = World::new();
    assert_eq!(w.remit.try_get(&9), Err(Ok(Error::NotFound)));
    assert_eq!(w.remit.try_finalize(&9), Err(Ok(Error::NotFound)));
}

// ---------------------------------------------------------------- payment-time checks

#[test]
fn mark_paid_after_pay_window() {
    let w = World::new();
    let id = w.funded();
    w.advance(PAY_WINDOW + 1);
    assert_eq!(
        w.remit.try_mark_paid(&w.operator, &id, &w.order("o"), &QUOTED),
        Err(Ok(Error::PayWindowClosed))
    );
}

#[test]
fn mark_paid_below_guarantee() {
    let w = World::new();
    let id = w.funded();
    assert_eq!(
        w.remit.try_mark_paid(&w.operator, &id, &w.order("o"), &(MIN - 1)),
        Err(Ok(Error::BelowGuarantee))
    );
}

#[test]
fn mark_paid_rechecks_spread_at_payment_time() {
    let w = World::new();
    let id = w.funded();
    // Baht weakens 1% between open and payout: fewer USD per baht, so the
    // market amount for 50 USDC rises and the same payout is ~160 bps under.
    w.price(THB_PRICE * 99 / 100);
    assert_eq!(
        w.remit.try_mark_paid(&w.operator, &id, &w.order("o"), &QUOTED),
        Err(Err(InvokeError::Contract(RATE_GUARD_SPREAD_EXCEEDED)))
    );
    assert_eq!(w.state(id), State::Funded);
}

#[test]
fn reused_order_id_is_refused() {
    let w = World::new();
    w.paid("order-1");
    let second = w.funded();
    assert_eq!(
        w.remit.try_mark_paid(&w.operator, &second, &w.order("order-1"), &QUOTED),
        Err(Ok(Error::OrderAlreadyUsed))
    );
}

// ---------------------------------------------------------------- transition table

#[derive(Clone, Copy, Debug)]
enum Call {
    Attach,
    Fund,
    MarkPaid,
    Attest,
    Finalize,
    FinalizeUnchallenged,
    Refund,
    Resolve,
    RefundDisputed,
}

const ALL_CALLS: [Call; 9] = [
    Call::Attach,
    Call::Fund,
    Call::MarkPaid,
    Call::Attest,
    Call::Finalize,
    Call::FinalizeUnchallenged,
    Call::Refund,
    Call::Resolve,
    Call::RefundDisputed,
];

/// Which call is legal from which state (spec 3.3). Time guards are satisfied
/// by `reach` so only the state guard decides.
fn legal(state: State, call: Call) -> bool {
    matches!(
        (state, call),
        (State::Opened, Call::Attach)
            | (State::EscrowReady, Call::Fund)
            | (State::Funded, Call::MarkPaid)
            | (State::Funded, Call::Refund)
            | (State::Paid, Call::Attest)
            | (State::Paid, Call::FinalizeUnchallenged)
            | (State::Delivered, Call::Finalize)
            | (State::Disputed, Call::Resolve)
            | (State::Disputed, Call::RefundDisputed)
    )
}

fn invoke(w: &World, id: u64, call: Call, order: &str) -> Result<(), Error> {
    let r = match call {
        Call::Attach => w.remit.try_attach_escrow(&w.operator, &id).map(|_| ()),
        Call::Fund => w.remit.try_fund(&w.sender, &id).map(|_| ()),
        Call::MarkPaid => w.remit.try_mark_paid(&w.operator, &id, &w.order(order), &QUOTED).map(|_| ()),
        Call::Attest => w.remit.try_attest_delivery(&w.recipient, &id, &QUOTED).map(|_| ()),
        Call::Finalize => w.remit.try_finalize(&id).map(|_| ()),
        Call::FinalizeUnchallenged => w.remit.try_finalize_unchallenged(&id).map(|_| ()),
        Call::Refund => w.remit.try_refund_unpaid(&id).map(|_| ()),
        Call::Resolve => w.remit.try_resolve(&w.arbiter, &id, &USDC_50, &0).map(|_| ()),
        Call::RefundDisputed => w.remit.try_refund_disputed(&id).map(|_| ()),
    };
    match r {
        Ok(_) => Ok(()),
        Err(Ok(e)) => Err(e),
        Err(Err(e)) => panic!("{call:?} failed outside the remittance contract: {e:?}"),
    }
}

/// Drive a fresh remittance into `state`.
fn reach(w: &World, state: State) -> u64 {
    let id = w.open();
    let order = std::format!("order-{id}");
    let steps: &[Call] = match state {
        State::Opened => &[],
        State::EscrowReady => &[Call::Attach],
        State::Funded => &[Call::Attach, Call::Fund],
        State::Paid => &[Call::Attach, Call::Fund, Call::MarkPaid],
        State::Delivered => &[Call::Attach, Call::Fund, Call::MarkPaid, Call::Attest],
        State::Disputed => &[Call::Attach, Call::Fund, Call::MarkPaid],
        State::Finalized => &[Call::Attach, Call::Fund, Call::MarkPaid, Call::Attest, Call::Finalize],
        State::Resolved => &[Call::Attach, Call::Fund, Call::MarkPaid],
        State::Refunded => &[Call::Attach, Call::Fund],
    };
    for call in steps {
        invoke(w, id, *call, &order).unwrap();
    }
    match state {
        State::Disputed => w.remit.attest_delivery(&w.recipient, &id, &0),
        State::Resolved => {
            w.remit.attest_delivery(&w.recipient, &id, &0);
            w.remit.resolve(&w.arbiter, &id, &USDC_50, &0);
        }
        State::Refunded => {
            w.advance(PAY_WINDOW + 1);
            w.remit.refund_unpaid(&id);
        }
        _ => {}
    }
    assert_eq!(w.state(id), state);
    id
}

#[test]
fn every_illegal_transition_is_bad_state() {
    let states = [
        State::Opened,
        State::EscrowReady,
        State::Funded,
        State::Paid,
        State::Delivered,
        State::Disputed,
        State::Finalized,
        State::Resolved,
        State::Refunded,
    ];
    for state in states {
        for call in ALL_CALLS {
            if legal(state, call) {
                continue;
            }
            let w = World::new();
            let id = reach(&w, state);
            // Open every time window so only the state guard can refuse.
            w.advance(PAY_WINDOW + CHALLENGE_WINDOW + 1);
            assert_eq!(
                invoke(&w, id, call, "fresh-order"),
                Err(Error::BadState),
                "{call:?} from {state:?}"
            );
            assert_eq!(w.state(id), state, "{call:?} changed {state:?}");
        }
    }
}

#[test]
fn terminal_states_are_reached_once() {
    for state in [State::Finalized, State::Resolved, State::Refunded] {
        let w = World::new();
        let id = reach(&w, state);
        w.advance(PAY_WINDOW + CHALLENGE_WINDOW + 1);
        for call in ALL_CALLS {
            assert_eq!(invoke(&w, id, call, "again"), Err(Error::BadState));
        }
    }
}

// ---------------------------------------------------------------- properties

/// Deterministic xorshift; no extra crates.
fn next(seed: &mut u64) -> u64 {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 7;
    *seed ^= *seed << 17;
    *seed
}

#[test]
fn released_never_exceeds_escrowed_over_random_resolutions() {
    let mut seed = 0xdead_beef_cafe_f00du64;
    for _ in 0..12 {
        let w = World::new();
        let id = w.paid("order-1");
        w.remit.attest_delivery(&w.recipient, &id, &0);
        let to_sender = (next(&mut seed) % (USDC_50 as u64 + 1)) as i128;
        let before = w.usdc_total(id);
        let sender_before = w.usdc.balance(&w.sender);
        w.remit.resolve(&w.arbiter, &id, &to_sender, &(USDC_50 - to_sender));
        let released = (w.usdc.balance(&w.sender) - sender_before)
            + w.usdc.balance(&w.operator)
            + w.usdc.balance(&w.fee_to);
        assert_eq!(released, USDC_50, "every escrowed unit leaves exactly once");
        assert_eq!(w.usdc_total(id), before);
    }
}

// ---------------------------------------------------------------- auth

#[test]
fn state_changes_require_the_named_actor() {
    let w = World::new();
    let id = w.open();
    let expect = |who: &Address, fname: &str| {
        let auths = w.env.auths();
        assert!(
            auths.iter().any(|(addr, inv)| addr == who
                && matches!(&inv.function,
                    soroban_sdk::testutils::AuthorizedFunction::Contract((_, f, _)) if *f == Symbol::new(&w.env, fname))),
            "{fname} must be authorized by its actor"
        );
    };
    expect(&w.sender, "open");
    w.remit.attach_escrow(&w.operator, &id);
    expect(&w.operator, "attach_escrow");
    w.remit.fund(&w.sender, &id);
    expect(&w.sender, "fund");
    w.remit.mark_paid(&w.operator, &id, &w.order("o"), &QUOTED);
    expect(&w.operator, "mark_paid");
    w.remit.attest_delivery(&w.recipient, &id, &0);
    expect(&w.recipient, "attest_delivery");
    w.remit.resolve(&w.arbiter, &id, &USDC_50, &0);
    expect(&w.arbiter, "resolve");
}

#[test]
fn calls_without_signatures_fail() {
    let w = World::new();
    let id = w.open();
    w.remit.attach_escrow(&w.operator, &id);
    w.env.set_auths(&[]);
    assert!(w.remit.try_fund(&w.sender, &id).is_err());
    assert_eq!(w.state(id), State::EscrowReady);
}

// ---------------------------------------------------------------- budget (U9)

#[test]
fn fund_and_finalize_fit_the_network_budget() {
    let w = World::new();
    let id = w.open();
    w.remit.attach_escrow(&w.operator, &id);

    w.env.cost_estimate().budget().reset_default();
    w.remit.fund(&w.sender, &id);
    let fund_cpu = w.env.cost_estimate().budget().cpu_instruction_cost();

    w.env.cost_estimate().budget().reset_unlimited();
    w.remit.mark_paid(&w.operator, &id, &w.order("o"), &QUOTED);
    w.remit.attest_delivery(&w.recipient, &id, &QUOTED);

    w.env.cost_estimate().budget().reset_default();
    w.remit.finalize(&id);
    let finalize_cpu = w.env.cost_estimate().budget().cpu_instruction_cost();

    std::println!("budget: fund cpu={fund_cpu} finalize cpu={finalize_cpu}");
    // Default test budget mirrors the network per-transaction limit.
    assert!(fund_cpu < 100_000_000 && finalize_cpu < 100_000_000);
}
