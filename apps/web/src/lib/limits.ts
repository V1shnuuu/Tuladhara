import { RateLimiter } from "./guard";

// Shared by every route that spends the operator's testnet XLM. One transfer
// takes up to five sponsored or operator steps. 15 a minute per client covers
// a few transfers in a row; 300 an hour across everyone bounds the spend.
export const perClient = new RateLimiter(15, 60_000);
export const everyone = new RateLimiter(300, 3_600_000);
