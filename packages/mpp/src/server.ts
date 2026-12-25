// The Machine Payments Protocol (MPP) on Stellar testnet, server side.
// @stellar/mpp is built against @stellar/stellar-sdk 15 and the rest of this repository uses 17, so
// nothing from either library crosses this package's API: only strings, Request and Response.
import { USDC_SAC_TESTNET } from "@stellar/mpp";
import { Mppx, Store, stellar } from "@stellar/mpp/charge/server";

export interface ChargeGuardOptions {
  /** Public address (G...) that is paid. It needs a testnet USDC trustline. */
  recipient: string;
  /** Price in test USDC as a decimal string, for example "0.001". */
  price: string;
  /** Signs the payment challenges, so a buyer cannot alter one. Not a Stellar key. */
  secretKey: string;
  description?: string;
}

/**
 * `respond` runs before the payment is verified or submitted, also for a request that has not paid,
 * so it must have no side effects. When its response is not a 2xx, that response is returned and no
 * payment is asked for or taken.
 */
export type ChargeGuard = (
  request: Request,
  respond: () => Response | Promise<Response>,
) => Promise<Response>;

/**
 * Create it once per process: the used payments it refuses a second time are remembered in memory,
 * in the guard. The buyer builds, pays the fee for and signs the transaction; this side submits it,
 * so the server holds no Stellar key.
 */
export function createChargeGuard(options: ChargeGuardOptions): ChargeGuard {
  if (options.secretKey.length < 32) {
    throw new Error("the MPP secret key must be at least 32 characters");
  }
  const mppx = Mppx.create({
    secretKey: options.secretKey,
    methods: [
      stellar.charge({
        recipient: options.recipient,
        currency: USDC_SAC_TESTNET,
        network: "stellar:testnet",
        store: Store.memory(),
      }),
    ],
  });
  return async (request, respond) => {
    const response = await respond();
    if (!response.ok) return response;
    const result = await mppx.charge({
      amount: options.price,
      ...(options.description === undefined ? {} : { description: options.description }),
    })(request);
    return result.status === 402 ? result.challenge : result.withReceipt(response);
  };
}
