# Pinned versions (resolved 2026-12-06)

| Tool / package             | Version                          |
| -------------------------- | -------------------------------- |
| Stellar testnet protocol   | 30                               |
| stellar-cli                | 30.0.1                           |
| soroban-sdk                | 30.0.0                           |
| rustc                      | 1.100.1 (target `wasm32v1-none`) |
| rustup                     | 1.29.3                           |
| Node                       | 26.14.0                          |
| pnpm (via corepack 0.37.0) | 10.26.0                          |
| GitHub CLI                 | 2.106.1                          |
| MSVC Build Tools           | 2026 (18.12.1)                   |

JavaScript packages resolved from npm on this date, to be pinned exactly at install: @stellar/stellar-sdk 17.5.0, next 16.5.0, react/react-dom 19.3.1, tailwindcss 4.3.5, @tanstack/react-query 5.108.6, zod 4.6.7, tsx 4.23.15, pino 10.4.0, vitest 5.1.2, eslint 10.16.0, prettier 3.10.2, @playwright/test 1.65.2, typescript 6.0.3 (7.x is outside the typescript-eslint 8.74 peer range), smart-account-kit 0.11.0 (U5 candidate). The Trustless Work escrow is used as a pinned wasm (contracts/vendor, sha256 d7b5b8d4f00e654b51b117a0c656cf6e43db73026d80c900480cef1e2c4bff50, built from Trustless-Work-Smart-Escrow single-release-develop-v2 at a61ca9e); no REST client is used.

Full Orbit, added 2026-12-25: viem 2.58.15 (pinned exactly; Sepolia side of the CCTP transfer, in scripts/ and apps/web, where it is loaded only for that step). For the MPP paid quote, all pinned exactly in packages/mpp: viem 2.58.15 (a peer of mppx) and, in that package only, @stellar/mpp 0.7.1, mppx 0.6.29 and @stellar/stellar-sdk 15.1.0 (@stellar/mpp does not work with 17.5.0, which everything else keeps using). For the Axelar receipt proof, in packages/receipt-proof, all pinned exactly: solc 0.8.39 (evmVersion prague), @axelar-network/axelar-gmp-sdk-solidity 6.2.0, @ethereumjs/evm, common and util 10.2.0 (tests only) and viem 2.58.15; Axelar's Stellar testnet gateway and gas service are version 1.1.2.
