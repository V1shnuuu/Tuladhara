// Axelar testnet facts for the route Stellar -> Ethereum Sepolia, checked against
// axelar-contract-deployments/axelar-chains-config/info/testnet.json on 2026-12-25.

export const AXELAR = {
  stellar: {
    chain: "stellar-2026-q1-2",
    gateway: "CB2JYOOZPHO43R57TC5PXV22QICKIDC5NKRF62BZG2J6JYFUIQPIAYY3",
    gasService: "CCLZOCGHHC6F6JCZHEUP53LDQHRBPPCNRYXOVFZFS3O63OGRC47CKCGV",
    /** Native XLM. */
    gasToken: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  },
  ethereum: {
    chain: "ethereum-sepolia",
    chainId: 11155111,
    gateway: "0xe432150cce91c13a887f7D836923d5597adD8E31",
  },
} as const;

/**
 * Gas asked of Axelar for `ReceiptProof.execute`. Measured 2026-12-25 with eth_estimateGas on
 * Sepolia against the real gateway: about 716,000 for a first proof (Glamsterdam made new storage
 * slots expensive).
 */
export const EXECUTE_GAS_LIMIT = 900_000;

const API = "https://testnet.api.axelarscan.io";
export const axelarscanLink = (txHash: string) => `https://testnet.axelarscan.io/gmp/${txHash}`;

async function post(path: string, body: unknown): Promise<unknown> {
  const response = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`Axelarscan answered ${response.status}`);
  return response.json();
}

/** Axelar's price for delivering one proof, in stroops. */
export async function estimateFeeStroops(): Promise<bigint> {
  const fee = await post("/gmp/estimateGasFee", {
    sourceChain: AXELAR.stellar.chain,
    destinationChain: AXELAR.ethereum.chain,
    sourceTokenSymbol: "XLM",
    gasLimit: EXECUTE_GAS_LIMIT,
    gasMultiplier: "auto",
  });
  if (!/^[1-9]\d*$/.test(String(fee))) throw new Error("Axelarscan gave no fee estimate.");
  return BigInt(String(fee));
}

export interface Delivery {
  status: string;
  is_insufficient_fee?: boolean;
  not_enough_gas_to_execute?: boolean;
  executed?: { transactionHash: string };
}

/** What Axelarscan knows about the message sent in `txHash`, once it has seen it. */
export async function findDelivery(txHash: string): Promise<Delivery | undefined> {
  const found = (await post("/gmp/searchGMP", { txHash })) as { data?: Delivery[] };
  return found.data?.[0];
}
