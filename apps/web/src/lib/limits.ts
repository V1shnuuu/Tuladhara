import { RateLimiter } from "./guard";

// Shared by every route that spends the operator's testnet XLM. A first passkey
// payment takes about nine calls (ten if the family makes a passkey too), and
// people behind one address share a count. 45 a minute per client covers about
// five such payments; 300 an hour across everyone bounds the spend.
export const perClient = new RateLimiter(45, 60_000);
export const everyone = new RateLimiter(300, 3_600_000);
