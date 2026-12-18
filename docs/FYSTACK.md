# Running the Fystack MPC leg

A 2-of-3 MPC wallet from Fystack's open-source [stellar-wallet](https://github.com/fystack/stellar-wallet) sends the payout's USDC on Stellar **testnet** ([ADR-011](adr/011-fystack-mpc-signs-the-usdc-leg.md)). The baht leg stays simulated. It runs locally, so the live site does not use it.

## Evidence

Receipt 46 on the previous testnet [receipts contract](https://stellar.expert/explorer/testnet/contract/CCEIVRN3VCL2A3BIFH7MMTJWPSYH2LINHJO4Q3ATIU63KT4Z5L3PTZUB) was closed through it, before the Dec 17 redeploy, so the live Spread Board does not list it: [the MPC-signed 100 USDC transfer](https://stellar.expert/explorer/testnet/tx/e039a254413f3c52f4797a37fd33afb9ecbecdcf75f8861bdcc55989273deb99) (memo `tuladhara 46`).

## Start the wallet

Needs Docker. Tested on Windows 11 with Git Bash against upstream commit `7e96fbf`. At that commit the stack did not start cleanly there, so these steps include the fixes we needed.

1. Clone it outside this repo: `git clone https://github.com/fystack/stellar-wallet`.
2. On Windows, convert the scripts to LF line endings (`sed -i 's/\r$//' start.sh stop.sh scripts/*.sh`), make sure `python3` is a real Python and not the Microsoft Store stub, and set `MSYS_NO_PATHCONV=1`.
3. Run `./start.sh`.
4. In `infra/mpcium.docker.yaml`, set the NATS URL to `nats://nats:4222` and the Consul address to `consul:8500` (the file points at `10.8.0.1`). Set `event_initiator_pubkey` to the `public_key` in `mpcium/event_initiator.identity.json`.
5. Copy [`scripts/fystack-local/docker-compose.override.yaml`](../scripts/fystack-local/docker-compose.override.yaml) next to the wallet's `docker-compose.yaml`. The pinned UI image did not load the API proxy, so the override serves the built UI from stock nginx. Extract the UI first: `docker create stellar-wallet-ui`, then `docker cp <id>:/usr/share/nginx/html/. - | tar -x -C ui-dist --exclude=50x.html`.
6. `docker compose up -d --force-recreate`, then open `http://localhost:8080`.

The override runs the backend as root and drops some container hardening on the UI. It is for a local testnet demo only; do not use it on a shared or public machine.

## Connect the app

1. Register on the local wallet and create a `treasury` and a `partner` wallet. Fund both with Friendbot and add a USDC trustline to both (issuer in `deployments/testnet.json`).
2. Send test USDC to the treasury.
3. Set `FYSTACK_BASE_URL`, `FYSTACK_EMAIL`, `FYSTACK_PASSWORD`, `FYSTACK_WALLET_ID` and `FYSTACK_PARTNER_ADDRESS` in `apps/web/.env.local` (see `.env.example`).
4. `pnpm --filter @tuladhara/scripts exec tsx fystack-spike.ts` checks the login and balances without sending anything.
5. Run a testnet transfer in the app. The receipt and the Spread Board link to the MPC-signed transaction.

Optionally set `FYSTACK_TREASURY_ADDRESS` to the treasury's public address, and the app also checks that the transaction came from it.

## If a payout is blocked

Each payout is recorded in `apps/web/.data/payouts` before it is sent, and is never sent twice. If the app says a payout may already have been sent, look for its memo in the treasury wallet and on the ledger. Delete that payment's file only when you are sure that nothing was sent.
