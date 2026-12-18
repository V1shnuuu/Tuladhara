// Fystack: an MPC wallet signs the USDC leg of a payout (ADR-011). Server side only.
//
// This talks to a self-hosted copy of github.com/fystack/stellar-wallet (testnet only; a 2-of-3
// mpcium cluster signs, so the key is never assembled). The backend uses email + password session
// cookies, so we log in once and reuse the cookie. It never touches Fystack's hosted mainnet API.

export interface FystackConfig {
  base: string;
  email: string;
  password: string;
  /** The treasury wallet that sends the USDC. */
  walletId: string;
  /** Where the USDC goes: a stand-in for an off-ramp deposit address. */
  partner: string;
  /** The USDC asset this project uses on testnet. */
  assetCode: string;
  assetIssuer: string;
  /** The treasury's public G... address. When set, the ledger check also requires it to be the sender. */
  treasury?: string;
  fetch?: typeof fetch;
}

const LOCAL_HOST = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;
const STELLAR_ACCOUNT = /^G[A-Z2-7]{55}$/;

/**
 * Null unless every setting is present, so the simulated payout keeps working without Fystack.
 * Only a local stack is accepted: the wallet is unaudited and testnet only, and a hosted URL could
 * be a mainnet service.
 */
export function fystackConfig(
  issuer: string,
  env: Record<string, string | undefined> = process.env,
): FystackConfig | null {
  const base = env.FYSTACK_BASE_URL?.replace(/\/+$/, "");
  const email = env.FYSTACK_EMAIL;
  const password = env.FYSTACK_PASSWORD;
  const walletId = env.FYSTACK_WALLET_ID;
  const partner = env.FYSTACK_PARTNER_ADDRESS;
  if (!base || !email || !password || !walletId || !partner) return null;
  if (!LOCAL_HOST.test(base)) return null;
  if (!STELLAR_ACCOUNT.test(partner)) return null;
  const treasury = env.FYSTACK_TREASURY_ADDRESS || undefined;
  if (treasury && !STELLAR_ACCOUNT.test(treasury)) return null;
  return {
    base,
    email,
    password,
    walletId,
    partner,
    assetCode: "USDC",
    assetIssuer: issuer,
    ...(treasury ? { treasury } : {}),
  };
}

export class FystackError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "FystackError";
  }
}

const FRIENDLY: Record<string, string> = {
  AUTH_FAILED: "The Fystack wallet did not accept our login.",
  UNREACHABLE: "The Fystack wallet is not running.",
  SIGN_FAILED: "The Fystack wallet could not sign the payment.",
  HELD: "The Fystack wallet is holding this payment for approval.",
  TIMEOUT: "The Fystack payment did not confirm in time.",
  BAD_RESPONSE: "The Fystack wallet sent an answer we could not read.",
};

function fail(code: string, status = 0, detail?: string): never {
  const text = FRIENDLY[code] ?? "The Fystack wallet refused the request.";
  throw new FystackError(code, detail ? `${text} (${detail})` : text, status);
}

interface Envelope<T> {
  data?: T;
  error?: { code?: string; message?: string };
}

/** What the wallet reports about one transaction. `txHash` appears once it is signed and sent. */
export interface FystackTx {
  id: string;
  status: "signing" | "broadcast" | "confirmed" | "failed" | string;
  txHash?: string;
  error?: string;
}

export interface FystackClient {
  /** Open a session now, so a wallet that is down or refuses the login fails before anything is sent. */
  login(): Promise<void>;
  /** Send `amount` USDC (a decimal string such as "12.5") to the partner address. */
  sendUsdc(amount: string, memo: string): Promise<FystackTx>;
  get(transactionId: string): Promise<FystackTx>;
  /** Poll until the transaction is confirmed or failed, or the time runs out. */
  waitConfirmed(transactionId: string, timeoutMs?: number): Promise<FystackTx>;
}

export function fystack(cfg: FystackConfig): FystackClient {
  const doFetch = cfg.fetch ?? fetch;
  let cookie: string | null = null;

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await doFetch(`${cfg.base}/api/v1${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          // The wallet's CSRF guard refuses an unsafe request without this header.
          "x-csrf-protection": "1",
          ...(cookie ? { cookie } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      return fail("UNREACHABLE");
    }
    if (path === "/auth/login" && res.ok) {
      const set = res.headers.getSetCookie?.() ?? [];
      cookie = set.map((c) => c.split(";")[0]).join("; ") || null;
    }
    const json = await res.json().then(
      (j: Envelope<T>) => j,
      () => null,
    );
    if (!res.ok) {
      if (res.status === 401 && path !== "/auth/login") cookie = null;
      const code = path === "/auth/login" ? "AUTH_FAILED" : (json?.error?.code ?? "REFUSED");
      return fail(code, res.status, json?.error?.message);
    }
    if (!json || json.data === undefined) return fail("BAD_RESPONSE", res.status);
    return json.data;
  }

  async function ensureLogin(): Promise<void> {
    if (cookie) return;
    await call("POST", "/auth/login", { email: cfg.email, password: cfg.password });
    if (!cookie) fail("AUTH_FAILED", 200, "no session cookie");
  }

  async function authed<T>(method: string, path: string, body?: unknown): Promise<T> {
    await ensureLogin();
    try {
      return await call<T>(method, path, body);
    } catch (e) {
      // The session expired: log in once more and retry once.
      if (e instanceof FystackError && e.status === 401) {
        await ensureLogin();
        return call<T>(method, path, body);
      }
      throw e;
    }
  }

  return {
    login: ensureLogin,
    async sendUsdc(amount, memo) {
      const out = await authed<{ transaction?: FystackTx; request?: unknown }>(
        "POST",
        "/transactions",
        {
          wallet_id: cfg.walletId,
          to: cfg.partner,
          amount,
          memo,
          memo_type: "text",
          asset_code: cfg.assetCode,
          asset_issuer: cfg.assetIssuer,
        },
      );
      // A held payment comes back as a request, not a transaction: an approval policy is on.
      if (!out.transaction) return fail("HELD", 202);
      return out.transaction;
    },
    get(transactionId) {
      return authed<FystackTx>("GET", `/transactions/${encodeURIComponent(transactionId)}`);
    },
    async waitConfirmed(transactionId, timeoutMs = 60_000) {
      const stop = Date.now() + timeoutMs;
      for (;;) {
        const tx = await this.get(transactionId);
        if (tx.status === "confirmed") return tx;
        if (tx.status === "failed") return fail("SIGN_FAILED", 0, tx.error);
        if (Date.now() >= stop) return fail("TIMEOUT");
        await new Promise((r) => setTimeout(r, 1500));
      }
    },
  };
}
