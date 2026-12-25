#![no_std]
//! Sends a copy of a finalized receipt to ReceiptProof on Ethereum over Axelar
//! General Message Passing. Every field is read from the receipts and remittance
//! contracts, so a caller chooses only which receipt to send and pays the gas.

mod payload;

use landed_types::{Receipt, TTL_BUMP, TTL_THRESHOLD};
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, xdr::ToXdr,
    Address, Bytes, BytesN, Env, Map, String, Symbol, TryFromVal, Val,
};

/// Axelar's Stellar gateway, as deployed on testnet (version 1.1.2).
#[contractclient(name = "GatewayClient")]
pub trait GatewayInterface {
    fn call_contract(
        env: Env,
        caller: Address,
        destination_chain: String,
        destination_address: String,
        payload: Bytes,
    );
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Token {
    pub address: Address,
    pub amount: i128,
}

/// Axelar's Stellar gas service (version 1.1.2).
#[contractclient(name = "GasServiceClient")]
pub trait GasServiceInterface {
    #[allow(clippy::too_many_arguments)]
    fn pay_gas(
        env: Env,
        sender: Address,
        destination_chain: String,
        destination_address: String,
        payload: Bytes,
        spender: Address,
        token: Token,
        metadata: Bytes,
    );
}

#[contractclient(name = "ReceiptStoreClient")]
pub trait ReceiptStoreInterface {
    fn get(env: Env, id: u64) -> Receipt;
}

/// The remittance contract's `get` returns a struct. It is read here as a map, so
/// that only the field used has to keep its name.
#[contractclient(name = "PayoutStoreClient")]
pub trait PayoutStoreInterface {
    fn get(env: Env, id: u64) -> Map<Symbol, Val>;
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NotAdmin = 501,
    DestinationAlreadySet = 502,
    DestinationNotSet = 503,
    BadDestination = 504,
    BadGasAmount = 505,
    UnknownReceipt = 506,
    UnknownRemittance = 507,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub receipts: Address,
    pub remittance: Address,
    pub gateway: Address,
    pub gas_service: Address,
    pub gas_token: Address,
    /// Axelar's name for the destination chain.
    pub destination_chain: String,
}

#[contracttype]
enum Key {
    Config,
    Destination,
}

#[contractevent(topics = ["proof_sent"])]
#[derive(Clone)]
pub struct ProofSent {
    #[topic]
    pub id: u64,
    pub payer: Address,
    pub gas_amount: i128,
    pub payload_hash: BytesN<32>,
}

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_BUMP);
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&Key::Config).unwrap()
}

/// `0x` and 40 hex digits in the EIP-55 capitals, the one form accepted: the
/// destination cannot be changed, and the checksum catches a mistyped address.
fn is_checksummed_address(env: &Env, address: &String) -> bool {
    let mut text = [0u8; 42];
    if address.len() as usize != text.len() {
        return false;
    }
    address.copy_into_slice(&mut text);
    let (prefix, digits) = text.split_at(2);
    if prefix != b"0x" || !digits.iter().all(u8::is_ascii_hexdigit) {
        return false;
    }
    let mut lower = [0u8; 40];
    lower.copy_from_slice(digits);
    lower.make_ascii_lowercase();
    let hash = env
        .crypto()
        .keccak256(&Bytes::from_slice(env, &lower))
        .to_array();
    digits.iter().enumerate().all(|(i, digit)| {
        let nibble = if i % 2 == 0 {
            hash[i / 2] >> 4
        } else {
            hash[i / 2] & 0x0f
        };
        !digit.is_ascii_alphabetic() || digit.is_ascii_uppercase() == (nibble >= 8)
    })
}

/// The first 32 bytes of `bytes`, zero-padded.
fn bytes32(bytes: Bytes) -> [u8; 32] {
    let mut word = [0; 32];
    let taken = bytes.len().min(32);
    bytes
        .slice(0..taken)
        .copy_into_slice(&mut word[..taken as usize]);
    word
}

fn symbol_bytes(env: &Env, symbol: Symbol) -> [u8; 32] {
    // XDR of a symbol: a 4-byte type tag, a 4-byte length, then the characters.
    let xdr = symbol.to_xdr(env);
    let mut length = [0; 4];
    xdr.slice(4..8).copy_into_slice(&mut length);
    bytes32(xdr.slice(8..8 + u32::from_be_bytes(length)))
}

fn read_receipt(env: &Env, cfg: &Config, id: u64) -> Result<Receipt, Error> {
    match ReceiptStoreClient::new(env, &cfg.receipts).try_get(&id) {
        Ok(Ok(receipt)) => Ok(receipt),
        _ => Err(Error::UnknownReceipt),
    }
}

/// The payout order id the remittance contract recorded, as bytes32; zeros when
/// it recorded none.
fn read_order_id(env: &Env, cfg: &Config, id: u64) -> Result<[u8; 32], Error> {
    let fields = match PayoutStoreClient::new(env, &cfg.remittance).try_get(&id) {
        Ok(Ok(fields)) => fields,
        _ => return Err(Error::UnknownRemittance),
    };
    let value = fields
        .get(Symbol::new(env, "gaian_order_id"))
        .ok_or(Error::UnknownRemittance)?;
    let order_id =
        Option::<String>::try_from_val(env, &value).map_err(|_| Error::UnknownRemittance)?;
    Ok(order_id.map_or([0; 32], |text| bytes32(text.to_bytes())))
}

fn build_payload(env: &Env, cfg: &Config, id: u64) -> Result<Bytes, Error> {
    let receipt = read_receipt(env, cfg, id)?;
    let order_id = read_order_id(env, cfg, id)?;
    let currency = symbol_bytes(env, receipt.local.clone());
    Ok(Bytes::from_array(
        env,
        &payload::encode(&receipt, currency, order_id),
    ))
}

/// Pay Axelar for the delivery, then send. The gas service matches the payment
/// to the message by sender, chain, address and payload.
fn pay_and_call(
    env: &Env,
    cfg: &Config,
    destination: &String,
    payload: &Bytes,
    payer: &Address,
    gas_amount: i128,
) {
    let this = env.current_contract_address();
    GasServiceClient::new(env, &cfg.gas_service).pay_gas(
        &this,
        &cfg.destination_chain,
        destination,
        payload,
        payer,
        &Token {
            address: cfg.gas_token.clone(),
            amount: gas_amount,
        },
        &Bytes::new(env),
    );
    GatewayClient::new(env, &cfg.gateway).call_contract(
        &this,
        &cfg.destination_chain,
        destination,
        payload,
    );
}

#[contract]
pub struct ReceiptSender;

#[contractimpl]
impl ReceiptSender {
    pub fn __constructor(env: Env, config: Config) {
        env.storage().instance().set(&Key::Config, &config);
        bump_instance(&env);
    }

    /// Bind the ReceiptProof contract every proof goes to. Callable once.
    pub fn set_destination(env: Env, admin: Address, evm_address: String) -> Result<(), Error> {
        if admin != config(&env).admin {
            return Err(Error::NotAdmin);
        }
        admin.require_auth();
        if env.storage().instance().has(&Key::Destination) {
            return Err(Error::DestinationAlreadySet);
        }
        if !is_checksummed_address(&env, &evm_address) {
            return Err(Error::BadDestination);
        }
        env.storage()
            .instance()
            .set(&Key::Destination, &evm_address);
        bump_instance(&env);
        Ok(())
    }

    /// Send receipt `id`, with `payer` paying `gas_amount` of the gas token to
    /// Axelar. Anyone may call this, any number of times.
    pub fn send(env: Env, payer: Address, id: u64, gas_amount: i128) -> Result<(), Error> {
        payer.require_auth();
        let destination: String = env
            .storage()
            .instance()
            .get(&Key::Destination)
            .ok_or(Error::DestinationNotSet)?;
        if gas_amount <= 0 {
            return Err(Error::BadGasAmount);
        }
        let cfg = config(&env);
        let payload = build_payload(&env, &cfg, id)?;
        pay_and_call(&env, &cfg, &destination, &payload, &payer, gas_amount);
        bump_instance(&env);
        let payload_hash = env.crypto().keccak256(&payload).to_bytes();
        ProofSent {
            id,
            payer,
            gas_amount,
            payload_hash,
        }
        .publish(&env);
        Ok(())
    }

    pub fn destination(env: Env) -> Option<String> {
        env.storage().instance().get(&Key::Destination)
    }

    pub fn config(env: Env) -> Config {
        config(&env)
    }
}

#[cfg(test)]
mod test;
