# ADR-007: Passkey smart wallets with server-side fee sponsorship

Status: Accepted (testnet). Built for both the sender and the family; the sponsored test wallet of [ADR-009](009-the-family-needs-no-xlm.md) remains the family's other choice.

## Context

Senders should not manage seed phrases or hold XLM for fees. Spike U5 showed a passkey smart wallet (`smart-account-kit` 0.11, on the OpenZeppelin `stellar-accounts` contracts) authorizing a nested USDC transfer of the same shape as `remittance.fund`, verified on testnet with real P-256 WebAuthn signatures. Stellar's [Passkey Kit](https://github.com/stellar/passkey-kit) (moved from the archived kalepail/passkey-kit) is the reference for the same pattern; the spike used `smart-account-kit` because it was the maintained OpenZeppelin-based option at the time.

## Decision

- **Our own minimal wallet contract.** `contracts/passkey_wallet` is a Soroban custom account that stores one secp256r1 public key. Its `__check_auth` checks that `clientDataJSON` is a `webauthn.get` whose challenge is the base64url of the authorization payload, that the user-presence flag is set, and that the signature verifies over `authenticatorData ‖ sha256(clientDataJSON)`. About 150 lines with 7 tests, against a kit with context rules, policies and many signers. That generality is not needed for one key per wallet, and the U5 spike showed it costs an extra step, deriving `contextRuleIds`.
- **The device signs only auth entries.** The browser builds the sender's `open`, `fund` or `refund_unpaid` call, or the family's `attest_delivery`, simulates it, and asks the passkey to sign the authorization payload. The private key never leaves the authenticator.
- **The operator is source and fee payer.** `/api/chain/passkey` deploys a wallet for a public key (salt = sha256 of the key, so one wallet per passkey), tops it up with test USDC, and submits signed calls. Because the passkey's signature covers the authorization and not the envelope, the server rebuilds the envelope with a fresh sequence number inside its single operator lane.
- **The wasm is uploaded once** by `scripts/deploy.ts` (`passkeyWalletWasmHash` in `deployments/testnet.json`). The constructor stores the key and nothing else, so a deploy costs about 0.005 XLM. Every authorized call extends the wallet's TTL.
- The WebAuthn `rpId` is the page's host, so a passkey made on `localhost` works only there.

## Consequences

- Neither the sender nor the family needs a seed phrase or XLM. Passkey, browser test wallet and Freighter are the sender's three choices on the Review screen, and the passkey is recommended where the browser supports it; the family chooses between their own passkey and a test wallet. In this demo both passkeys live on one device; in use, the family's would be on theirs.
- The operator co-signs nothing a passkey did not authorize. `/api/chain/passkey` refuses any call that is not one of four remittance functions, that asks for the operator's own authorization, or that bids more than 2 XLM. For `open` and `fund` the sender must be a passkey wallet that signed it; for `attest_delivery`, the recipient must be, and must be the one the payment names, with the payment waiting for confirmation. Same-origin and rate limits match the other operator routes.
- The wallet has not been audited. Losing the passkey loses the wallet; there is no recovery signer. Both are acceptable on testnet and would need the audited kit, or a second signer, before mainnet.
