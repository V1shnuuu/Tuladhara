extern crate std;

use super::*;
use p256::ecdsa::{signature::Signer, Signature as P256Signature, SigningKey};
use soroban_sdk::{testutils::BytesN as _, vec, Address, IntoVal};
use std::{format, string::String, vec::Vec as StdVec};

struct Passkey {
    key: SigningKey,
}

impl Passkey {
    fn new(seed: u8) -> Self {
        Passkey { key: SigningKey::from_slice(&[seed; 32]).unwrap() }
    }

    fn public(&self, env: &Env) -> BytesN<65> {
        let point = self.key.verifying_key().to_encoded_point(false);
        BytesN::from_array(env, point.as_bytes().try_into().unwrap())
    }

    /// What a browser returns for navigator.credentials.get with `challenge`.
    fn assert(&self, env: &Env, payload: &[u8; 32], flags: u8, kind: &str) -> Signature {
        let mut auth_data = StdVec::from([0x49u8; 32]); // rpIdHash
        auth_data.push(flags);
        auth_data.extend_from_slice(&[0, 0, 0, 7]);
        let mut challenge = [0u8; 43];
        base64url(payload, &mut challenge);
        let json = format!(
            "{{\"type\":\"{kind}\",\"challenge\":\"{}\",\"origin\":\"https://tuladhara.example\",\"crossOrigin\":false}}",
            String::from_utf8(challenge.to_vec()).unwrap()
        );
        let mut signed = auth_data.clone();
        signed.extend_from_slice(&sha256(json.as_bytes()));
        let sig: P256Signature = self.key.sign(&signed);
        let sig = sig.normalize_s().unwrap_or(sig);
        Signature {
            authenticator_data: Bytes::from_slice(env, &auth_data),
            client_data_json: Bytes::from_slice(env, json.as_bytes()),
            signature: BytesN::from_array(env, &sig.to_bytes().into()),
        }
    }
}

fn sha256(data: &[u8]) -> [u8; 32] {
    let env = Env::default();
    env.crypto().sha256(&Bytes::from_slice(&env, data)).to_array()
}

fn setup(passkey: &Passkey) -> (Env, Address) {
    let env = Env::default();
    let wallet = env.register(PasskeyWallet, (passkey.public(&env),));
    (env, wallet)
}

fn check(env: &Env, wallet: &Address, payload: &BytesN<32>, sig: Signature) -> Result<(), Result<Error, soroban_sdk::InvokeError>> {
    env.try_invoke_contract_check_auth::<Error>(wallet, payload, sig.into_val(env), &vec![env])
}

#[test]
fn stores_the_public_key() {
    let passkey = Passkey::new(7);
    let (env, wallet) = setup(&passkey);
    assert_eq!(PasskeyWalletClient::new(&env, &wallet).public_key(), passkey.public(&env));
}

#[test]
fn accepts_an_assertion_over_the_payload() {
    let passkey = Passkey::new(7);
    let (env, wallet) = setup(&passkey);
    let payload = BytesN::<32>::random(&env);
    let sig = passkey.assert(&env, &payload.to_array(), 0x05, "webauthn.get");
    assert_eq!(check(&env, &wallet, &payload, sig), Ok(()));
}

#[test]
fn refuses_another_payload() {
    let passkey = Passkey::new(7);
    let (env, wallet) = setup(&passkey);
    let signed_for = BytesN::<32>::random(&env);
    let sig = passkey.assert(&env, &signed_for.to_array(), 0x05, "webauthn.get");
    let other = BytesN::<32>::random(&env);
    assert_eq!(check(&env, &wallet, &other, sig), Err(Ok(Error::ChallengeMismatch)));
}

#[test]
fn refuses_a_registration_or_no_user_presence() {
    let passkey = Passkey::new(7);
    let (env, wallet) = setup(&passkey);
    let payload = BytesN::<32>::random(&env);
    let create = passkey.assert(&env, &payload.to_array(), 0x05, "webauthn.create");
    assert_eq!(check(&env, &wallet, &payload, create), Err(Ok(Error::ChallengeMismatch)));
    let absent = passkey.assert(&env, &payload.to_array(), 0x04, "webauthn.get");
    assert_eq!(check(&env, &wallet, &payload, absent), Err(Ok(Error::NotPresent)));
}

#[test]
fn refuses_short_authenticator_data() {
    let passkey = Passkey::new(7);
    let (env, wallet) = setup(&passkey);
    let payload = BytesN::<32>::random(&env);
    let mut sig = passkey.assert(&env, &payload.to_array(), 0x05, "webauthn.get");
    sig.authenticator_data = sig.authenticator_data.slice(0..36);
    assert_eq!(check(&env, &wallet, &payload, sig), Err(Ok(Error::BadAuthenticatorData)));
}

#[test]
fn refuses_another_passkey() {
    let owner = Passkey::new(7);
    let thief = Passkey::new(9);
    let (env, wallet) = setup(&owner);
    let payload = BytesN::<32>::random(&env);
    let sig = thief.assert(&env, &payload.to_array(), 0x05, "webauthn.get");
    assert!(check(&env, &wallet, &payload, sig).is_err());
}

#[test]
fn base64url_matches_the_browser() {
    // btoa(String.fromCharCode(...Array(32).keys())) with +/ -> -_ and no padding.
    let mut out = [0u8; 43];
    let input: [u8; 32] = core::array::from_fn(|i| i as u8);
    base64url(&input, &mut out);
    assert_eq!(&out, b"AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8");
}
