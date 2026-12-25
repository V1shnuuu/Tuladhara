//! The golden files are shared with packages/receipt-proof, where viem produced
//! them and ReceiptProof decodes them: matching them here proves both sides agree.
extern crate std;

use super::*;
use escrow_agent::{EscrowAgent, EscrowAgentClient as AgentClient};
use landed_types::{DeliveryBasis, ReflectorAsset, DAY_IN_LEDGERS};
use rate_guard::{RateGuard, RateGuardClient as GuardClient};
use receipts::{Receipts, ReceiptsClient as StoreClient};
use remittance::{Remittance, RemittanceContract, RemittanceContractClient};
use soroban_sdk::testutils::{storage::Instance, Address as _, Ledger, MockAuth, MockAuthInvoke};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::{IntoVal, Vec};
use std::string::{String as StdString, ToString};
use test_support::{MockReflector, MockReflectorClient};

mod escrow_wasm {
    soroban_sdk::contractimport!(file = "../vendor/trustless_work_escrow.wasm");
}

const GOLDEN_TYPICAL: &str = include_str!("../../../packages/receipt-proof/fixtures/typical.hex");
const GOLDEN_NEGATIVE: &str = include_str!("../../../packages/receipt-proof/fixtures/negative.hex");
const GOLDEN_EXTREMES: &str = include_str!("../../../packages/receipt-proof/fixtures/extremes.hex");

const DESTINATION: &str = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const CHAIN: &str = "ethereum-sepolia";
const GAS: i128 = 1_000_000;
const T0: u64 = 1_796_580_900;

// ---- stand-ins that record what they are told --------------------------------

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Call {
    caller: Address,
    chain: String,
    address: String,
    payload: Bytes,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payment {
    message: Call,
    spender: Address,
    token: Token,
    metadata: Bytes,
}

mod mock_gateway {
    use super::*;

    #[contract]
    pub struct MockGateway;

    #[contractimpl]
    impl MockGateway {
        pub fn call_contract(
            env: Env,
            caller: Address,
            destination_chain: String,
            destination_address: String,
            payload: Bytes,
        ) {
            caller.require_auth();
            let mut calls = Self::calls(env.clone());
            calls.push_back(Call {
                caller,
                chain: destination_chain,
                address: destination_address,
                payload,
            });
            env.storage().instance().set(&0u32, &calls);
        }

        pub fn calls(env: Env) -> Vec<Call> {
            env.storage()
                .instance()
                .get(&0u32)
                .unwrap_or_else(|| Vec::new(&env))
        }
    }
}

mod mock_gas {
    use super::*;

    #[contract]
    pub struct MockGas;

    #[contractimpl]
    impl MockGas {
        #[allow(clippy::too_many_arguments)]
        pub fn pay_gas(
            env: Env,
            sender: Address,
            destination_chain: String,
            destination_address: String,
            payload: Bytes,
            spender: Address,
            token: Token,
            metadata: Bytes,
        ) {
            spender.require_auth();
            TokenClient::new(&env, &token.address).transfer(
                &spender,
                env.current_contract_address(),
                &token.amount,
            );
            let mut payments = Self::payments(env.clone());
            payments.push_back(Payment {
                message: Call {
                    caller: sender,
                    chain: destination_chain,
                    address: destination_address,
                    payload,
                },
                spender,
                token,
                metadata,
            });
            env.storage().instance().set(&0u32, &payments);
        }

        pub fn payments(env: Env) -> Vec<Payment> {
            env.storage()
                .instance()
                .get(&0u32)
                .unwrap_or_else(|| Vec::new(&env))
        }
    }
}

/// Holds whole `Remittance` records of the real type, so that order ids of any
/// length can be set without running an escrow.
mod mock_remittance {
    use super::*;

    #[contract]
    pub struct MockRemittance;

    #[contractimpl]
    impl MockRemittance {
        pub fn set(env: Env, remittance: Remittance) {
            env.storage().persistent().set(&remittance.id, &remittance);
        }

        pub fn get(env: Env, id: u64) -> Remittance {
            env.storage().persistent().get(&id).unwrap()
        }
    }
}

use mock_gas::{MockGas, MockGasClient};
use mock_gateway::{MockGateway, MockGatewayClient};
use mock_remittance::{MockRemittance, MockRemittanceClient};

// ---- setup -------------------------------------------------------------------

fn hex(payload: &[u8]) -> StdString {
    let digits: StdString = payload.iter().map(|b| std::format!("{b:02x}")).collect();
    std::format!("0x{digits}")
}

fn typical(env: &Env) -> Receipt {
    Receipt {
        id: 1,
        local: Symbol::new(env, "THB"),
        usdc_amount: 500_000_000,
        oracle_local_open: 170_276,
        quoted_local_minor: 169_250,
        paid_local_minor: 169_250,
        delivered_local_minor: 169_250,
        spread_open_bps: 61,
        spread_paid_bps: 61,
        basis: DeliveryBasis::Recipient,
        finalized_at: 1_797_000_000,
    }
}

fn negative(env: &Env) -> Receipt {
    Receipt {
        id: 2,
        local: Symbol::new(env, "MXN"),
        usdc_amount: 100_000_000,
        oracle_local_open: 19_804,
        quoted_local_minor: 19_900,
        paid_local_minor: 19_900,
        delivered_local_minor: 19_900,
        spread_open_bps: -48,
        spread_paid_bps: -48,
        basis: DeliveryBasis::Optimistic,
        finalized_at: 1_797_000_001,
    }
}

const TYPICAL_ORDER: &str = "preview-1-1797000000000";

struct World<'a> {
    env: Env,
    admin: Address,
    payer: Address,
    cfg: Config,
    store: StoreClient<'a>,
    remit: MockRemittanceClient<'a>,
    gateway: MockGatewayClient<'a>,
    gas: MockGasClient<'a>,
    xlm: TokenClient<'a>,
    sender: ReceiptSenderClient<'a>,
}

impl<'a> World<'a> {
    /// Real receipts contract, recording stand-ins for the rest; no destination yet.
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let payer = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        StellarAssetClient::new(&env, &sac.address()).mint(&payer, &(100 * GAS));

        let store = StoreClient::new(&env, &env.register(Receipts, (admin.clone(),)));
        store.set_writer(&admin, &Address::generate(&env));
        let cfg = Config {
            admin: admin.clone(),
            receipts: store.address.clone(),
            remittance: env.register(MockRemittance, ()),
            gateway: env.register(MockGateway, ()),
            gas_service: env.register(MockGas, ()),
            gas_token: sac.address(),
            destination_chain: String::from_str(&env, CHAIN),
        };
        World {
            store,
            remit: MockRemittanceClient::new(&env, &cfg.remittance),
            gateway: MockGatewayClient::new(&env, &cfg.gateway),
            gas: MockGasClient::new(&env, &cfg.gas_service),
            xlm: TokenClient::new(&env, &cfg.gas_token),
            sender: ReceiptSenderClient::new(&env, &env.register(ReceiptSender, (cfg.clone(),))),
            env,
            admin,
            payer,
            cfg,
        }
    }

    fn ready() -> Self {
        let w = Self::new();
        w.sender.set_destination(&w.admin, &w.text(DESTINATION));
        w
    }

    fn text(&self, s: &str) -> String {
        String::from_str(&self.env, s)
    }

    fn payout(&self, id: u64, order_id: Option<&str>) {
        let who = Address::generate(&self.env);
        self.remit.set(&Remittance {
            id,
            sender: who.clone(),
            recipient: who,
            local: Symbol::new(&self.env, "THB"),
            usdc_amount: 1,
            quoted_local_minor: 1,
            max_spread_bps: 1,
            guaranteed_min_local_minor: 1,
            gaian_quote_id: self.text("q"),
            oracle_local_open: 1,
            spread_open_bps: 1,
            state: landed_types::State::Finalized,
            escrow: None,
            opened_at: 0,
            pay_deadline: 0,
            challenge_deadline: 0,
            gaian_order_id: order_id.map(|o| self.text(o)),
            paid_local_minor: 1,
            spread_paid_bps: 1,
            delivered_local_minor: 1,
            closed_at: 0,
        });
    }

    fn record(&self, receipt: &Receipt, order_id: Option<&str>) {
        self.store.record(receipt);
        self.payout(receipt.id, order_id);
    }

    fn sent_payload(&self) -> std::vec::Vec<u8> {
        let payload = self.gateway.calls().last().unwrap().payload;
        payload.iter().collect()
    }

    fn assert_nothing_sent(&self) {
        assert_eq!(self.gateway.calls().len(), 0);
        assert_eq!(self.gas.payments().len(), 0);
        assert_eq!(self.xlm.balance(&self.payer), 100 * GAS);
    }
}

// ---- sending -----------------------------------------------------------------

#[test]
fn pays_the_gas_and_sends_the_golden_payload() {
    let w = World::ready();
    w.record(&typical(&w.env), Some(TYPICAL_ORDER));
    w.sender.send(&w.payer, &1, &GAS);

    assert_eq!(hex(&w.sent_payload()), GOLDEN_TYPICAL.trim());
    let call = w.gateway.calls().get(0).unwrap();
    assert_eq!(call.caller, w.sender.address);
    assert_eq!(call.chain, w.text(CHAIN));
    assert_eq!(call.address, w.text(DESTINATION));
    // Axelar matches the payment to the message by these four.
    let paid = w.gas.payments().get(0).unwrap();
    assert_eq!(paid.message, call);
    assert_eq!(paid.spender, w.payer);
    assert_eq!(
        paid.token,
        Token {
            address: w.cfg.gas_token.clone(),
            amount: GAS
        }
    );
    assert_eq!(paid.metadata, Bytes::new(&w.env));
    assert_eq!(w.xlm.balance(&w.payer), 99 * GAS);
    assert_eq!(w.xlm.balance(&w.cfg.gas_service), GAS);
}

#[test]
fn emits_one_event_of_its_own() {
    use soroban_sdk::testutils::Events;
    let w = World::ready();
    w.record(&typical(&w.env), Some(TYPICAL_ORDER));
    w.sender.send(&w.payer, &1, &GAS);
    let own = w.env.events().all().filter_by_contract(&w.sender.address);
    assert_eq!(own.events().len(), 1);
}

#[test]
fn negative_numbers_are_sign_extended_and_a_long_order_id_is_cut() {
    let w = World::ready();
    let order = std::format!("fystack-{}", "ab".repeat(32));
    w.record(&negative(&w.env), Some(&order));
    w.sender.send(&w.payer, &2, &GAS);
    assert_eq!(hex(&w.sent_payload()), GOLDEN_NEGATIVE.trim());
}

#[test]
fn encodes_the_extremes_of_every_number() {
    let env = Env::default();
    let receipt = Receipt {
        id: u64::MAX,
        local: Symbol::new(&env, "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345"),
        usdc_amount: i128::MAX,
        oracle_local_open: i128::MIN,
        quoted_local_minor: i128::MAX,
        paid_local_minor: i128::MIN,
        delivered_local_minor: -1,
        spread_open_bps: i128::MIN,
        spread_paid_bps: i128::MAX,
        basis: DeliveryBasis::Arbiter,
        finalized_at: u64::MAX,
    };
    let currency = symbol_bytes(&env, receipt.local.clone());
    let encoded = payload::encode(&receipt, currency, *b"0123456789abcdef0123456789abcdef");
    assert_eq!(hex(&encoded), GOLDEN_EXTREMES.trim());
}

#[test]
fn order_ids_shorter_equal_and_longer_than_a_word() {
    let w = World::ready();
    let exact = "preview-123456789012345678901234";
    assert_eq!(exact.len(), 32);
    let longer = std::format!("{exact}-tail");
    let cases = [
        (1, Some("preview-1".to_string())),
        (2, Some(exact.to_string())),
        (3, Some(longer)),
        (4, Some(StdString::new())),
        (5, None),
    ];
    for (id, order) in cases {
        w.record(
            &Receipt {
                id,
                ..typical(&w.env)
            },
            order.as_deref(),
        );
        w.sender.send(&w.payer, &id, &GAS);
        let text = order.unwrap_or_default();
        let mut expected = [0u8; 32];
        let taken = text.len().min(32);
        expected[..taken].copy_from_slice(&text.as_bytes()[..taken]);
        assert_eq!(w.sent_payload()[384..], expected, "order of receipt {id}");
    }
}

#[test]
fn anyone_may_send_the_same_receipt_again() {
    let w = World::ready();
    w.record(&typical(&w.env), Some(TYPICAL_ORDER));
    w.sender.send(&w.payer, &1, &GAS);
    w.sender.send(&w.payer, &1, &GAS);
    assert_eq!(w.gateway.calls().len(), 2);
    assert_eq!(w.gateway.calls().get(0), w.gateway.calls().get(1));
}

#[test]
fn unknown_receipt_is_refused() {
    let w = World::ready();
    assert_eq!(
        w.sender.try_send(&w.payer, &9, &GAS),
        Err(Ok(Error::UnknownReceipt))
    );
    w.assert_nothing_sent();
}

#[test]
fn a_receipt_without_a_remittance_is_refused() {
    let w = World::ready();
    w.store.record(&typical(&w.env));
    assert_eq!(
        w.sender.try_send(&w.payer, &1, &GAS),
        Err(Ok(Error::UnknownRemittance))
    );
    w.assert_nothing_sent();
}

#[test]
fn nothing_is_sent_before_the_destination_is_set() {
    let w = World::new();
    w.record(&typical(&w.env), Some(TYPICAL_ORDER));
    assert_eq!(
        w.sender.try_send(&w.payer, &1, &GAS),
        Err(Ok(Error::DestinationNotSet))
    );
    w.assert_nothing_sent();
}

#[test]
fn gas_must_be_positive() {
    let w = World::ready();
    w.record(&typical(&w.env), Some(TYPICAL_ORDER));
    for gas in [0, -1, i128::MIN] {
        assert_eq!(
            w.sender.try_send(&w.payer, &1, &gas),
            Err(Ok(Error::BadGasAmount))
        );
    }
    w.assert_nothing_sent();
}

/// The tree a wallet signs: `send`, inside it the gas payment, inside that the
/// token transfer. `call_contract` needs no signature: the caller is the sender
/// contract itself.
fn send_as(w: &World, signer: &Address) -> bool {
    let env = &w.env;
    let id = 1u64;
    let token = Token {
        address: w.cfg.gas_token.clone(),
        amount: GAS,
    };
    let payload = Bytes::from_array(
        env,
        &payload::encode(
            &typical(env),
            symbol_bytes(env, Symbol::new(env, "THB")),
            bytes32(w.text(TYPICAL_ORDER).to_bytes()),
        ),
    );
    let transfer = MockAuthInvoke {
        contract: &w.cfg.gas_token,
        fn_name: "transfer",
        args: (w.payer.clone(), w.cfg.gas_service.clone(), GAS).into_val(env),
        sub_invokes: &[],
    };
    let pay = MockAuthInvoke {
        contract: &w.cfg.gas_service,
        fn_name: "pay_gas",
        args: (
            w.sender.address.clone(),
            w.cfg.destination_chain.clone(),
            w.text(DESTINATION),
            payload,
            w.payer.clone(),
            token,
            Bytes::new(env),
        )
            .into_val(env),
        sub_invokes: &[transfer],
    };
    let send = MockAuthInvoke {
        contract: &w.sender.address,
        fn_name: "send",
        args: (w.payer.clone(), id, GAS).into_val(env),
        sub_invokes: &[pay],
    };
    env.mock_auths(&[MockAuth {
        address: signer,
        invoke: &send,
    }]);
    w.sender.try_send(&w.payer, &id, &GAS).is_ok()
}

#[test]
fn only_the_payers_signature_is_needed() {
    let w = World::ready();
    w.record(&typical(&w.env), Some(TYPICAL_ORDER));
    assert!(send_as(&w, &w.payer));
    assert_eq!(w.gateway.calls().len(), 1);
}

#[test]
fn without_the_payers_signature_nothing_is_sent() {
    let w = World::ready();
    w.record(&typical(&w.env), Some(TYPICAL_ORDER));
    assert!(!send_as(&w, &w.admin));
    w.env.mock_auths(&[]);
    assert!(w.sender.try_send(&w.payer, &1, &GAS).is_err());
    w.assert_nothing_sent();
}

// ---- the destination ---------------------------------------------------------

#[test]
fn accepts_the_eip55_examples() {
    for address in [
        "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
        "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
        "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
        "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
        "0x8617E340B3D01FA5F11F306F4090FD50E238070D",
        "0xde709f2102306220921060314715629080e2fb77",
    ] {
        let w = World::new();
        w.sender.set_destination(&w.admin, &w.text(address));
        assert_eq!(w.sender.destination(), Some(w.text(address)));
    }
}

#[test]
fn refuses_every_other_form() {
    let w = World::new();
    for address in [
        "",
        "0x",
        "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed",
        "0x5AAEB6053F3E94C9B9A09F33669435E7EF1BEAED",
        "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD",
        "0X5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
        "005aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
        "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAe",
        "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed0",
        "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeg",
    ] {
        assert_eq!(
            w.sender.try_set_destination(&w.admin, &w.text(address)),
            Err(Ok(Error::BadDestination)),
            "{address}"
        );
    }
    assert_eq!(w.sender.destination(), None);
}

#[test]
fn destination_is_set_once_and_only_by_the_admin() {
    let w = World::new();
    let other = Address::generate(&w.env);
    let address = w.text(DESTINATION);
    assert_eq!(
        w.sender.try_set_destination(&other, &address),
        Err(Ok(Error::NotAdmin))
    );
    w.sender.set_destination(&w.admin, &address);
    assert_eq!(w.env.auths()[0].0, w.admin);
    let second = w.text("0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359");
    assert_eq!(
        w.sender.try_set_destination(&w.admin, &second),
        Err(Ok(Error::DestinationAlreadySet))
    );
    assert_eq!(w.sender.destination(), Some(address));
}

#[test]
fn setting_the_destination_needs_the_admins_signature() {
    let w = World::new();
    w.env.mock_auths(&[]);
    assert!(w
        .sender
        .try_set_destination(&w.admin, &w.text(DESTINATION))
        .is_err());
    assert_eq!(w.sender.destination(), None);
}

#[test]
fn sending_extends_the_instance() {
    let w = World::ready();
    w.record(&typical(&w.env), Some(TYPICAL_ORDER));
    w.env
        .ledger()
        .set_sequence_number(w.env.ledger().sequence() + 24 * DAY_IN_LEDGERS);
    w.store.stats(&Symbol::new(&w.env, "THB"));
    w.sender.send(&w.payer, &1, &GAS);
    let ttl = w
        .env
        .as_contract(&w.sender.address, || w.env.storage().instance().get_ttl());
    assert!(ttl >= 30 * DAY_IN_LEDGERS - 1, "ttl was {ttl}");
}

// ---- against the real remittance contract ------------------------------------

/// One remittance taken to a receipt by the deployed contracts, so the order id
/// is read from the real `get`.
#[test]
fn reads_the_order_id_from_the_real_remittance_contract() {
    const USDC: i128 = 500_000_000;
    const PRICE: i128 = 2_936_410_848_511;
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(T0);
    let [admin, from, to, operator, arbiter, fee_to] =
        core::array::from_fn(|_| Address::generate(&env));
    let thb = Symbol::new(&env, "THB");

    let usdc = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    StellarAssetClient::new(&env, &usdc).mint(&from, &USDC);
    let oracle = env.register(MockReflector, (14u32, 300u32));
    MockReflectorClient::new(&env, &oracle).set_price(
        &ReflectorAsset::Other(thb.clone()),
        &PRICE,
        &T0,
    );
    let guard = env.register(RateGuard, (admin.clone(), oracle, 600u64));
    GuardClient::new(&env, &guard).set_corridor(&admin, &thb, &2, &true);
    let store = env.register(Receipts, (admin.clone(),));
    let agent = env.register(EscrowAgent, (admin.clone(),));
    let remit_config = remittance::Config {
        arbiter,
        operator: operator.clone(),
        rate_guard: guard,
        receipts: store.clone(),
        escrow_agent: agent.clone(),
        usdc: usdc.clone(),
        escrow_wasm_hash: env.deployer().upload_contract_wasm(escrow_wasm::WASM),
        trustless_work_fee_to: fee_to,
        max_usdc_amount: USDC,
        pay_window_secs: 600,
        challenge_window_secs: 120,
    };
    let remit_id = env.register(RemittanceContract, (remit_config,));
    StoreClient::new(&env, &store).set_writer(&admin, &remit_id);
    AgentClient::new(&env, &agent).bind(&admin, &remit_id);

    let remit = RemittanceContractClient::new(&env, &remit_id);
    let quote = String::from_str(&env, "q-1");
    let order = String::from_str(&env, TYPICAL_ORDER);
    let id = remit.open(
        &from,
        &to,
        &thb,
        &USDC,
        &169_250,
        &100,
        &168_000,
        &(T0 + 60),
        &quote,
    );
    remit.attach_escrow(&operator, &id);
    remit.fund(&from, &id);
    remit.mark_paid(&operator, &id, &order, &169_250);
    remit.attest_delivery(&to, &id, &169_250);
    remit.finalize(&id);

    let gas_token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    StellarAssetClient::new(&env, &gas_token).mint(&from, &GAS);
    let cfg = Config {
        admin: admin.clone(),
        receipts: store,
        remittance: remit_id,
        gateway: env.register(MockGateway, ()),
        gas_service: env.register(MockGas, ()),
        gas_token,
        destination_chain: String::from_str(&env, CHAIN),
    };
    let sender = ReceiptSenderClient::new(&env, &env.register(ReceiptSender, (cfg.clone(),)));
    sender.set_destination(&admin, &String::from_str(&env, DESTINATION));
    sender.send(&from, &id, &GAS);

    let payload = MockGatewayClient::new(&env, &cfg.gateway)
        .calls()
        .get(0)
        .unwrap()
        .payload;
    let sent: std::vec::Vec<u8> = payload.iter().collect();
    assert_eq!(
        &sent[384..384 + TYPICAL_ORDER.len()],
        TYPICAL_ORDER.as_bytes()
    );
    assert!(sent[384 + TYPICAL_ORDER.len()..].iter().all(|b| *b == 0));
    assert_eq!(sent.len(), payload::LENGTH);
}
