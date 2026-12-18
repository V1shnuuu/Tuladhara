# Tuladhara

**See the rate before you send. Refuse it if it is worse.**

Tuladhara sends USDC on Stellar to a family member in Thailand, paid out in Thai baht. Before any money moves, the sender sets two limits: the least the family must receive, and how far below the market rate they will accept. Every offer is measured against a live market rate on chain, and the payment stops if the offer is worse. After payout, the recipient confirms what arrived, and a public receipt records the real spread.

> Payments are bounded against a decentralized price oracle, and delivery is attested by the recipient.

[![CI](https://github.com/V1shnuuu/Tuladhara/actions/workflows/ci.yml/badge.svg)](https://github.com/V1shnuuu/Tuladhara/actions/workflows/ci.yml) ![Rust](https://img.shields.io/badge/contracts-Rust%20%2F%20Soroban-B7410E) ![TypeScript](https://img.shields.io/badge/app-TypeScript%20%2F%20React-3178C6) ![Network](https://img.shields.io/badge/network-Stellar%20testnet-0E7A5F) ![License](https://img.shields.io/badge/license-MIT-lightgrey)

**Live demo: [tuladhara.vercel.app](https://tuladhara.vercel.app/)** (runs real Stellar testnet transfers, or an instant preview in your browser). **What is real, what is simulated, and how to check: [docs/EVIDENCE.md](docs/EVIDENCE.md).** Demo video: [watch on YouTube](https://youtu.be/zOD0Uz90a98). Fystack MPC leg: [how it works and how to run it](docs/FYSTACK.md).

![Home: the live market rate and a spread check against it](docs/screenshots/01-home.webp)

**Everything here is testnet or free tier:** Stellar testnet with test USDC, the Reflector and Trustless Work testnet deployments, an x402 testnet payment, and free hosting. No mainnet endpoint is configured. The baht payout is still simulated; the Gaian sandbox client is written but not connected yet ([ADR-010](docs/adr/010-gaian-is-the-payout-partner.md)), and it refuses any non-sandbox URL.

## See it work

A real transfer on Stellar testnet, through the web app: every step is a transaction on the deployed contracts, and the receipt is written to the receipts contract.

| Track: each step links to its transaction        | Receipt: what arrived, against the market at send    |
| ------------------------------------------------ | ---------------------------------------------------- |
| ![Track](docs/screenshots/10-testnet-track.webp) | ![Receipt](docs/screenshots/11-testnet-receipt.webp) |

| An offer worse than the limit is refused     | The Spread Board reads the receipts contract, with live contract events |
| -------------------------------------------- | ----------------------------------------------------------------------- |
| ![Refused](docs/screenshots/08-refused.webp) | ![Spread Board](docs/screenshots/07-board.webp)                         |

| Sender and family each approve with a passkey: no seed phrase, no XLM                             | Mobile, dark theme                                                         |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| ![How you'll approve: passkey, test wallet or Freighter](docs/screenshots/12-passkey-review.webp) | ![Home on a phone in the dark theme](docs/screenshots/09-mobile-dark.webp) |

The first transfer, on the previous contracts, step by step (2 USDC, quoted ฿67.39 against a ฿67.73 market, 0.51% under):
[open](https://stellar.expert/explorer/testnet/tx/c9c93578bd5ed3af98cb90c9dada0319c032d6bec7f9d016e1dd1a7123c17188) ·
[attach escrow](https://stellar.expert/explorer/testnet/tx/1345e9065d67c32612aa7f3666d54442c3f84bf4a9ee0a94e3672925958f0ae9) ·
[fund](https://stellar.expert/explorer/testnet/tx/486ee9f8962817551b0c12c2366f465cfd7f9156ad562a6251ebee129eb8025e) ·
[mark paid](https://stellar.expert/explorer/testnet/tx/0a0605ae216ab77ea2fabd9090b61630904298eaf999208510930707b6a0aff4) ·
[family confirms](https://stellar.expert/explorer/testnet/tx/eb1509df1490803ec7dbc5548c4011647d9d07fc2e556247d0c016ad6b11e09c) ·
[finalize and receipt](https://stellar.expert/explorer/testnet/tx/cd6bea8114b2a7b4775560b9d26e6f5fe7fce4fa1c16e758f1be3a106b3a4c84).
A shortfall resolved by the arbiter, also on the previous contracts: [resolve](https://stellar.expert/explorer/testnet/tx/12f9019ab8cb9148bfd59337ee36e9c2667c5336386f5eac3329d973e8c95e9f).
Receipts since the Dec 17 redeploy: [receipts contract](https://stellar.expert/explorer/testnet/contract/CC3KW6EQAYABRERGKESUE2VLWJAFA7LXDU7DVIJXDTU3VQEHKCOZZMTR).
The latest scripted run, with every transaction it sent: [docs/DEMO.md](docs/DEMO.md).

Why it is built this way: [architecture decision records](docs/adr/README.md).

---

## How it fits together

```mermaid
flowchart LR
    subgraph Client["Web app · Next.js + React (TypeScript)"]
        UI["Single-page journey<br/>recipient → amount → review → track → receipt"]
        API["/api/market<br/>server route"]
    end

    subgraph Chain["Stellar · Soroban contracts (Rust)"]
        RG["rate_guard<br/>spread and freshness check"]
        REM["remittance<br/>state machine"]
        ESC["Trustless Work escrow<br/>one per transfer"]
        AG["escrow_agent<br/>dispute resolver"]
        RC["receipts<br/>public record + corridor stats"]
    end

    ORA[("Reflector<br/>fiat price oracle")]
    OP["Operator worker<br/>(TypeScript)"]
    PAY["Payout partner<br/>PromptPay, THB"]

    UI --> API --> ORA
    UI -->|"open · fund · attest"| REM
    REM -->|"check(quote)"| RG --> ORA
    REM -->|"deploys + funds"| ESC
    REM -->|"refund / split"| AG --> ESC
    REM -->|"record"| RC
    OP -->|"attach escrow · mark paid"| REM
    OP --> PAY
```

| Part                       | Language                    | Role                                                                                                                                                   |
| -------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `contracts/rate_guard`     | Rust (Soroban)              | Converts the USDC amount at the oracle rate and refuses offers whose spread is over the sender's limit, or whose market reading is stale.              |
| `contracts/remittance`     | Rust (Soroban)              | Owns each transfer's lifecycle. Deploys a dedicated escrow from a pinned wasm, re-checks the spread at payout, and enforces who may call what.         |
| `contracts/escrow_agent`   | Rust (Soroban)              | Holds the escrow's dispute-resolver role, and acts only when the remittance contract asks.                                                             |
| `contracts/passkey_wallet` | Rust (Soroban)              | A custom account holding one P-256 passkey key. Verifies WebAuthn signatures in `__check_auth`, so a sender can approve with Face ID or a fingerprint. |
| `contracts/receipts`       | Rust (Soroban)              | Append-only receipts plus per-corridor count, volume and volume-weighted spread.                                                                       |
| `contracts/landed_types`   | Rust                        | Shared types and the checked integer rate math, tested against independent golden vectors (`scripts/golden.py`).                                       |
| `apps/web`                 | TypeScript (React, Next.js) | The single-page sender experience.                                                                                                                     |
| `packages/bindings/*`      | TypeScript                  | Generated contract clients.                                                                                                                            |

---

## A transfer, start to finish

```mermaid
sequenceDiagram
    autonumber
    actor S as Sender
    participant W as Web app
    participant R as remittance
    participant G as rate_guard
    participant O as Reflector
    participant E as Escrow
    participant P as Operator + payout partner
    actor F as Family

    S->>W: amount, minimum, max spread
    W->>P: request offer
    P-->>W: quoted THB
    S->>R: open(quote, limits)
    R->>G: check(local, usdc, quote, max)
    G->>O: lastprice(THB)
    O-->>G: price, timestamp
    alt spread over limit, below minimum, or stale reading
        G-->>R: error
        R-->>S: refused, nothing moves
    else within limits
        G-->>R: evaluation
        P->>R: attach_escrow
        R->>E: deploy + initialize
        S->>R: fund
        R->>E: fund_escrow(USDC)
        P->>F: pay THB by PromptPay
        P->>R: mark_paid(order, paid amount)
        R->>G: re-check spread at payout
        F->>R: attest_delivery(amount received)
        R->>E: release
        R->>R: record receipt
    end
```

---

## On-chain states

```mermaid
stateDiagram-v2
    [*] --> Opened: open (rate guard passes)
    Opened --> EscrowReady: attach_escrow (operator)
    EscrowReady --> Funded: fund (sender)
    Funded --> Paid: mark_paid (operator, spread re-checked)
    Funded --> Refunded: refund_unpaid (after the pay window)
    Paid --> Delivered: attest_delivery at or above floor (recipient)
    Paid --> Disputed: attest_delivery below floor (recipient)
    Paid --> Finalized: finalize_unchallenged (after the challenge window)
    Delivered --> Finalized: finalize
    Disputed --> Resolved: resolve (arbiter splits the escrow)
    Disputed --> Refunded: refund_disputed (arbiter silent for 7 days)
    Finalized --> [*]
    Resolved --> [*]
    Refunded --> [*]
```

Every other transition is rejected. The contract tests walk all of them.

---

## The rate check

The oracle quotes US dollars per one local unit. All math is integer, checked for overflow, and rounds against the payout partner:

```text
market_local = ceil( usdc × 10^(oracle_decimals + local_decimals) / (price × 10^7) )
spread_bps   = ceil( (market_local − quoted_local) × 10 000 / market_local )
```

```mermaid
flowchart TD
    A[Offer arrives] --> B{Market reading<br/>younger than 600 s?}
    B -- no --> X1[Paused: refresh market]
    B -- yes --> C{spread_bps ≤ sender's limit?}
    C -- no --> X2[Refused: offer worse than limit]
    C -- yes --> D{quoted ≥ sender's minimum?}
    D -- no --> X3[Refused: below minimum]
    D -- yes --> OK[Approved: open the transfer]
```

---

## The web app

One page, no route changes. Each step is a scene that animates into the next, with a shared spread meter, a step rail, light and dark themes, and reduced-motion support.

```mermaid
flowchart LR
    H((Home)) --> RC[Recipient<br/>PromptPay QR]
    RC --> AM[Amount<br/>limits + live meter]
    AM -->|beyond limit or stale| RF[Refused<br/>two ways forward]
    RF -->|raise limit| RV
    RF -->|adjust| AM
    AM -->|within| RV[Review<br/>under the hood]
    RV --> TR[Track<br/>timeline + family's screen]
    TR --> RT[Receipt<br/>stamped by basis]
    RT --> BD[Spread Board]
    H --> BD
```

**Live today:** the market rate, read from the Reflector oracle on testnet through `/api/market`, and the rate math, which mirrors the contracts and passes the same golden vectors. PromptPay QR payloads are parsed and checksum-verified. "Under the hood" links to the deployed contracts.

**Runs on Stellar testnet:** with the operator key configured, Approve runs a real transfer against the deployed contracts. On the Review screen, _How you'll approve_ offers three wallets. A **passkey** creates a smart wallet contract that only your device's Face ID, fingerprint or security key can move: no seed phrase, no XLM, the operator pays every fee ([ADR-007](docs/adr/007-passkey-smart-wallets-with-fee-sponsorship.md)). A **test wallet** kept in the browser is funded by friendbot and buys test USDC on the testnet DEX. **[Freighter](https://freighter.app)** signs with your own account on Testnet. The sender signs `open` and `fund`, the server-side operator signs `attach_escrow`, `mark_paid` and `finalize`, and the family signs `attest_delivery`, with their own passkey wallet or a test wallet (_Your family confirms with_). The family never holds XLM either: for a passkey wallet the operator submits the call and pays the fee; for a test wallet it sponsors the account's reserve and pays the fee with a fee bump ([ADR-009](docs/adr/009-the-family-needs-no-xlm.md)). Each step on the Track screen links to its transaction. The Spread Board reads the receipts contract, and its live feed shows the remittance contract's events from Soroban RPC as they land. A full send takes about a minute on a first run.

**Still simulated:** the baht payout itself. Until the payout partner (Gaian) is connected ([ADR-010](docs/adr/010-gaian-is-the-payout-partner.md)), the operator reports the quoted amount as paid, and the contract still re-checks it against the oracle. Because the paid amount is the quoted amount, a simulated receipt's spread is the quoted spread, not a measured one. The offer is an estimate, not a partner quote: the live market rate less a fixed 0.60% demo spread that nobody collects in this build. With a self-hosted Fystack testnet MPC wallet configured ([ADR-011](docs/adr/011-fystack-mpc-signs-the-usdc-leg.md); local only, so the live site does not use it), the USDC leg is sent by that wallet on the testnet and the receipt links to the transaction; the baht leg is still simulated and the receipt says so (receipt 46 on the previous contracts was closed this way: [the MPC-signed transfer](https://stellar.expert/explorer/testnet/tx/e039a254413f3c52f4797a37fd33afb9ecbecdcf75f8861bdcc55989273deb99)). "Instant preview" (under the hood on Review) runs the whole journey in the browser with compressed timings, for the 1 hour and 24 hour windows.

---

## Paid quote API (x402)

`GET /api/x402/quote?usdc=100` is the oracle-bounded quote as a machine-payable API, built on [x402 on Stellar](https://developers.stellar.org/docs/build/agentic-payments/x402). An unpaid request gets `402 Payment Required` with the price (0.001 USDC on `stellar:testnet`); a client that pays receives the Reflector mid-market THB amount, its age and its source. `scripts/x402-client.ts` shows an agent paying for it: run on 2026-12-12 against a local server, it made a throwaway testnet account, paid 0.001 USDC through the x402.org facilitator, and received the quote ([settlement transaction](https://stellar.expert/explorer/testnet/tx/03868a8e9aa6164c1898c00804edef26709de377fe0395b3e8bb579827dafec5)). The settlement facilitator is `X402_FACILITATOR_URL` (default `https://www.x402.org/facilitator`) and payments go to `X402_PAY_TO` (default the operator account, which needs a testnet USDC trustline).

## Deployed on Stellar testnet

| Contract                              | Address                                                                                                                                                                 |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| remittance                            | [`CAA6WIW7KEJHVJMBH664KIOQ3HBXQTJLTGIMXIFQD2CRB2B3PS7E63T7`](https://stellar.expert/explorer/testnet/contract/CAA6WIW7KEJHVJMBH664KIOQ3HBXQTJLTGIMXIFQD2CRB2B3PS7E63T7) |
| rate_guard                            | [`CDRZQXH4JDIDR4UCILCHB3XCKKXI4AMJ3BPUCX6U4TFIVFDQHUX2CLBY`](https://stellar.expert/explorer/testnet/contract/CDRZQXH4JDIDR4UCILCHB3XCKKXI4AMJ3BPUCX6U4TFIVFDQHUX2CLBY) |
| receipts                              | [`CC3KW6EQAYABRERGKESUE2VLWJAFA7LXDU7DVIJXDTU3VQEHKCOZZMTR`](https://stellar.expert/explorer/testnet/contract/CC3KW6EQAYABRERGKESUE2VLWJAFA7LXDU7DVIJXDTU3VQEHKCOZZMTR) |
| escrow_agent                          | [`CBZOXYWFMHCWZZ6X6QAWM47NWEADXMQM7T3JXU55LRYJGNYYTY7O2G2Z`](https://stellar.expert/explorer/testnet/contract/CBZOXYWFMHCWZZ6X6QAWM47NWEADXMQM7T3JXU55LRYJGNYYTY7O2G2Z) |
| Trustless Work escrow wasm (uploaded) | `d7b5b8d4f00e654b51b117a0c656cf6e43db73026d80c900480cef1e2c4bff50`                                                                                                      |

Wiring and parameters (THB corridor enabled with 2 minor decimals, 600 s maximum oracle age, 200 USDC cap, 1 h pay window, 24 h challenge window) are recorded in [`deployments/testnet.json`](deployments/testnet.json). Redeploy with `pnpm --filter @tuladhara/scripts run deploy`; keys stay in the Stellar CLI keystore.

**Why the Spread Board shows only a few receipts.** On Dec 17 these contracts were redeployed with a deadline for disputes the arbiter leaves open ([`refund_disputed`](contracts/remittance/src/lib.rs)). A receipts contract accepts one writer, once, so it was redeployed too and its history started again. The earlier payments, up to receipt #59, are still on chain in the previous [receipts contract](https://stellar.expert/explorer/testnet/contract/CCEIVRN3VCL2A3BIFH7MMTJWPSYH2LINHJO4Q3ATIU63KT4Z5L3PTZUB) and [remittance contract](https://stellar.expert/explorer/testnet/contract/CCKZYKGKLOWRGT7AEGPFJESS6I5XN3EZXXLVSS3VFIL77Y23IKE4HTUL).

---

## Run it

Requirements: Node 26, pnpm 10 (via corepack), Rust 1.100 with the `wasm32v1-none` target, and the Stellar CLI. Exact versions are in [`docs/VERSIONS.md`](docs/VERSIONS.md).

```bash
pnpm install && pnpm build
pnpm --filter @tuladhara/web dev        # http://localhost:3000
```

Without configuration the app runs in instant preview. To run real testnet transfers, give the web server the operator key (the account recorded in `deployments/testnet.json`) in `apps/web/.env.local`:

```bash
printf 'OPERATOR_SECRET_KEY=%s\n' "$(stellar keys secret tuladhara-operator)" > apps/web/.env.local
```

```bash
pnpm --filter @tuladhara/scripts e2e        # two real transfers on testnet, logged to docs/DEMO.md
pnpm --filter @tuladhara/operator start     # watcher: finalizes silent payments after 24 h, refunds unpaid ones after 1 h and disputes left open for 7 days
pnpm --filter @tuladhara/scripts arbiter    # list disputes; `arbiter <id> <usdc>` returns <usdc> to the sender
```

```bash
cargo test --workspace                  # 64 contract tests: golden, property, transition, auth, budget
pnpm test                               # unit tests: rate math, PromptPay, receipts, SDK, operator schedule
pnpm --filter @tuladhara/web e2e        # browser journeys, a real testnet transfer, and axe WCAG 2.1 AA checks in both themes
bash scripts/bindings.sh                # rebuild wasm and regenerate TypeScript clients
```

### Deploy the web app

On Vercel: import the repository, set **Root Directory** to `apps/web` (install and build commands come from [`apps/web/vercel.json`](apps/web/vercel.json)), and add `OPERATOR_SECRET_KEY` as an environment variable. Without it the site runs in instant preview only.

The operator pays every fee, so its endpoint is guarded: same-origin requests only, 15 steps a minute per client and 300 an hour in total (per server instance), escrow only for payments opened in the last 15 minutes, and a pause below `OPERATOR_MIN_XLM` (default 100) with the reason shown in the app. Top up from friendbot; the watcher warns below 500 XLM.

Secrets go in a git-ignored `.env.local`; see `.env.example` for the names. CI (`.github/workflows/ci.yml`) runs the contract tests, clippy, build, lint, typecheck and unit tests on every push and pull request.

---

## Repository

```text
contracts/      Soroban contracts (Rust) and the pinned escrow wasm
apps/web        Single-page web app (TypeScript, React)
apps/operator   Operator watcher: time-based settlement (TypeScript)
packages/sdk    Typed client for the deployed contracts, test wallets, error messages
packages/       Generated contract clients (bindings/); config/ is an empty placeholder
scripts/        Deploy, on-chain e2e, arbiter console, golden vectors, bindings
docs/           Decision records (adr/), versions, design system, spike evidence, screenshots
```

## Trust

| Verified on chain                                                                                                                                                                            | Not verified on chain                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| The offer was within the sender's spread limit and minimum, against a fresh oracle reading, at open and again at payout.                                                                     | That the payout partner's reported payout matches the bank transfer. The recipient's confirmation stands in for this. |
| Funds sit in an escrow that releases to the operator only after the recipient confirms or the challenge window passes unchallenged, and returns to the sender if the pay window ends unpaid. | The oracle's own sources. Reflector aggregates them off chain.                                                        |
| The receipt's numbers are the ones the contract checked.                                                                                                                                     | The identity behind a recipient's key.                                                                                |

Dispute amounts are decided by a named arbiter, and the sender is refunded if the arbiter does not decide within 7 days. The escrow keeps a 0.3% fee whenever it pays out, refunds included, so a refunded sender gets back 99.7% of what they sent.

Security policy, trusted roles and how to report a vulnerability: [SECURITY.md](SECURITY.md).

## Mainnet roadmap

Tuladhara runs on testnet only, and its contracts must not hold real funds yet. These come first, in this order:

1. **A real payout partner.** No baht is paid today. A licensed partner has to deliver it, or a sender's USDC would leave with nothing arriving.
2. **Licensing and identity checks.** Sending money to Thailand is a regulated activity.
3. **A security audit** of the contracts, including the passkey wallet.
4. **Key custody.** Admin and operator keys move to multisig or a custody wallet.
5. **Network support.** Add mainnet settings to [network.ts](packages/sdk/src/network.ts), replace friendbot funding, and confirm the mainnet Reflector feed serves THB and that Trustless Work and USDC addresses are right.
6. **A separate deployment with limits.** Real XLM for fees and reserves, a low per-payment cap and a small pilot before opening it up.

## License

MIT © V1shnuuu
