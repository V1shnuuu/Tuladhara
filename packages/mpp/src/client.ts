// The Machine Payments Protocol (MPP) on Stellar testnet, buyer side. As in server.ts, nothing from
// @stellar/mpp, mppx or @stellar/stellar-sdk 15 crosses this API.
import { Mppx, stellar } from "@stellar/mpp/charge/client";
import { Receipt } from "mppx";

/**
 * A fetch that pays: on HTTP 402 it signs the USDC transfer the server asks for with `secret` (a
 * testnet account that holds USDC and XLM) and sends the request again. It pays whatever price the
 * server asks, so call only servers you mean to pay.
 */
export function createPayingFetch(
  secret: string,
  options: { fetch?: typeof fetch } = {},
): (url: string, init?: RequestInit) => Promise<Response> {
  const client = Mppx.create({
    polyfill: false,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    methods: [stellar.charge({ secretKey: secret })],
  });
  return (url, init) => client.fetch(url, init);
}

/** The hash of the settlement transaction in a paid response's receipt, or null without a receipt. */
export function receiptTransaction(response: Response): string | null {
  if (!response.headers.has("Payment-Receipt")) return null;
  return Receipt.fromResponse(response).reference;
}
