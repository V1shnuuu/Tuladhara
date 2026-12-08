#![no_std]
//! A smart account controlled by one passkey (WebAuthn, P-256).
//!
//! The sender signs with Face ID, a fingerprint or a security key instead of
//! a seed phrase. Soroban calls `__check_auth` whenever this account must
//! authorize something (opening and funding a remittance); it accepts a
//! WebAuthn assertion whose challenge is the authorization payload.
//! See ADR-007.

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    Bytes, BytesN, Env, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// authenticator_data is shorter than the 37 bytes WebAuthn defines.
    BadAuthenticatorData = 401,
    /// The user-present flag is not set.
    NotPresent = 402,
    /// client_data_json is not a webauthn.get for this payload.
    ChallengeMismatch = 403,
    /// client_data_json is longer than this contract reads.
    ClientDataTooLong = 404,
}

/// A WebAuthn assertion, as the browser returns it (signature as raw r || s, low-S).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Signature {
    pub authenticator_data: Bytes,
    pub client_data_json: Bytes,
    pub signature: BytesN<64>,
}

#[contracttype]
enum Key {
    PublicKey,
}

const DAY_LEDGERS: u32 = 17_280;
const MAX_CLIENT_DATA: usize = 1024;

/// Keep the wallet alive while it is used. Extending the instance also extends
/// the shared wasm, so this stays short: deploying does not extend at all
/// (the network's minimum lifetime applies), and each use tops it up to two weeks.
fn bump(env: &Env) {
    env.storage().instance().extend_ttl(DAY_LEDGERS, 14 * DAY_LEDGERS);
}

#[contract]
pub struct PasskeyWallet;

#[contractimpl]
impl PasskeyWallet {
    /// `public_key`: the passkey's P-256 point, uncompressed (0x04 || x || y).
    pub fn __constructor(env: Env, public_key: BytesN<65>) {
        env.storage().instance().set(&Key::PublicKey, &public_key);
    }

    pub fn public_key(env: Env) -> BytesN<65> {
        env.storage().instance().get(&Key::PublicKey).unwrap()
    }
}

#[contractimpl]
impl CustomAccountInterface for PasskeyWallet {
    type Signature = Signature;
    type Error = Error;

    #[allow(non_snake_case)]
    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: Signature,
        _auth_contexts: Vec<Context>,
    ) -> Result<(), Error> {
        let Signature { authenticator_data, client_data_json, signature } = signature;

        // authenticator_data: rpIdHash (32) || flags (1) || signCount (4) || ...
        if authenticator_data.len() < 37 {
            return Err(Error::BadAuthenticatorData);
        }
        if authenticator_data.get_unchecked(32) & 0x01 == 0 {
            return Err(Error::NotPresent);
        }

        check_client_data(&client_data_json, &signature_payload.to_array())?;

        // WebAuthn signs authenticator_data || sha256(client_data_json).
        let mut signed = authenticator_data.clone();
        signed.append(&Bytes::from_array(&env, &env.crypto().sha256(&client_data_json).to_array()));
        let digest = env.crypto().sha256(&signed);
        let public_key: BytesN<65> = env.storage().instance().get(&Key::PublicKey).unwrap();
        env.crypto().secp256r1_verify(&public_key, &digest, &signature);
        bump(&env);
        Ok(())
    }
}

/// client_data_json must be a `webauthn.get` whose challenge is base64url(payload).
fn check_client_data(json: &Bytes, payload: &[u8; 32]) -> Result<(), Error> {
    let len = json.len() as usize;
    if len > MAX_CLIENT_DATA {
        return Err(Error::ClientDataTooLong);
    }
    let mut buf = [0u8; MAX_CLIENT_DATA];
    json.copy_into_slice(&mut buf[..len]);
    let json = &buf[..len];

    if !contains(json, b"\"type\":\"webauthn.get\"") {
        return Err(Error::ChallengeMismatch);
    }
    let mut expected = [0u8; 13 + 43 + 1];
    expected[..13].copy_from_slice(b"\"challenge\":\"");
    base64url(payload, &mut expected[13..56]);
    expected[56] = b'"';
    if contains(json, &expected) {
        Ok(())
    } else {
        Err(Error::ChallengeMismatch)
    }
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|w| w == needle)
}

/// Unpadded base64url of 32 bytes: 43 characters.
fn base64url(input: &[u8; 32], out: &mut [u8]) {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut o = 0;
    for chunk in input.chunks(3) {
        let n = match chunk.len() {
            3 => (chunk[0] as u32) << 16 | (chunk[1] as u32) << 8 | chunk[2] as u32,
            2 => (chunk[0] as u32) << 16 | (chunk[1] as u32) << 8,
            _ => (chunk[0] as u32) << 16,
        };
        let chars = chunk.len() + 1;
        for i in 0..chars {
            out[o] = ALPHABET[((n >> (18 - 6 * i)) & 63) as usize];
            o += 1;
        }
    }
}

#[cfg(test)]
mod test;
