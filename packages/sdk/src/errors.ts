// Contract error codes (contracts/*/src/lib.rs) and the plain-language
// message a sender should see for each.

export const CONTRACT_ERRORS: Record<number, { name: string; message: string }> = {
  101: {
    name: "CorridorDisabled",
    message: "Payments to this country are switched off right now.",
  },
  102: { name: "OracleMissing", message: "The market rate is not available right now." },
  103: {
    name: "OracleStale",
    message: "The market rate is too old to compare against. Try again in a minute.",
  },
  104: { name: "OraclePriceInvalid", message: "The market rate looks wrong, so nothing was sent." },
  105: { name: "AmountInvalid", message: "That amount is not valid." },
  106: {
    name: "SpreadExceeded",
    message: "The offer is worse than your limit, so nothing was sent.",
  },
  107: { name: "Overflow", message: "That amount is too large to check." },
  108: { name: "NotAdmin", message: "Only the administrator can do that." },
  201: { name: "NotAdmin", message: "Only the administrator can do that." },
  202: { name: "WriterAlreadySet", message: "The receipts writer is already set." },
  203: { name: "WriterNotSet", message: "Receipts are not set up yet." },
  204: { name: "DuplicateReceipt", message: "This receipt already exists." },
  205: { name: "NotFound", message: "No receipt with that number." },
  206: { name: "Overflow", message: "The receipt totals overflowed." },
  301: { name: "BadState", message: "This payment is not at a step where that can happen." },
  302: { name: "NotSender", message: "Only the sender can do that." },
  303: { name: "NotRecipient", message: "Only the recipient can confirm delivery." },
  304: { name: "NotOperator", message: "Only the payout operator can do that." },
  305: { name: "NotArbiter", message: "Only the reviewer can resolve a dispute." },
  306: {
    name: "QuoteExpired",
    message: "The quote expired before it reached the network. Get a fresh one.",
  },
  307: { name: "AmountOverCap", message: "That is over the per-payment limit." },
  308: { name: "AmountInvalid", message: "That amount is not valid." },
  309: {
    name: "OrderAlreadyUsed",
    message: "That payout was already reported for another payment.",
  },
  310: { name: "PayWindowClosed", message: "The payout window has closed." },
  311: { name: "PayWindowOpen", message: "The payout window is still open." },
  312: { name: "ChallengeWindowOpen", message: "The family can still report a problem." },
  313: { name: "BelowGuarantee", message: "The amount is below the guaranteed minimum." },
  314: { name: "ResolutionMismatch", message: "The split must add up to the amount in escrow." },
  315: { name: "NotFound", message: "No payment with that number." },
  316: { name: "Overflow", message: "That amount is too large." },
  317: {
    name: "DisputeWindowOpen",
    message: "The arbiter still has time to resolve this dispute.",
  },
  401: { name: "NotAdmin", message: "Only the administrator can do that." },
  402: { name: "AlreadyBound", message: "The escrow agent is already bound." },
  403: { name: "NotBound", message: "The escrow agent is not set up yet." },
};

// contracts/passkey_wallet, raised while the wallet checks a signature. The numbers overlap the
// escrow agent's above, so these apply only when the error is known to come from the wallet.
const PASSKEY_ERRORS: Record<number, { name: string; message: string }> = {
  401: {
    name: "BadAuthenticatorData",
    message: "Your device's passkey answer could not be read. Try again.",
  },
  402: {
    name: "NotPresent",
    message: "Your device did not confirm that you were there. Try again and approve the prompt.",
  },
  403: {
    name: "ChallengeMismatch",
    message: "The passkey signed something other than this step. Try again.",
  },
  404: {
    name: "ClientDataTooLong",
    message: "Your browser's passkey answer is too long for the wallet to check.",
  },
};

export class ContractError extends Error {
  constructor(
    readonly code: number,
    readonly contractName: string,
    message: string,
  ) {
    super(message);
    this.name = "ContractError";
  }
}

/** Find a contract error code in whatever the SDK threw ("Error(Contract, #306)", `{ code: 306 }`, ...). */
export function contractErrorCode(e: unknown): number | null {
  if (
    e &&
    typeof e === "object" &&
    "code" in e &&
    typeof (e as { code: unknown }).code === "number"
  ) {
    const code = (e as { code: number }).code;
    if (code in CONTRACT_ERRORS) return code;
  }
  const text =
    e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e ?? null);
  const m = /Error\(Contract, #(\d+)\)/.exec(text);
  return m ? Number(m[1]) : null;
}

/** Turn anything thrown by a contract call into a ContractError when it carries a known code. */
export function asContractError(e: unknown): unknown {
  const code = contractErrorCode(e);
  if (code === null) return e;
  const known = CONTRACT_ERRORS[code];
  return new ContractError(
    code,
    known?.name ?? `Error${code}`,
    known?.message ?? `Contract error ${code}.`,
  );
}

/**
 * `asContractError` for a call a passkey wallet signed. The host names the account whose
 * signature check failed; without that, a 401-404 could be the wallet's or the escrow agent's.
 */
export function asPasskeyError(e: unknown, wallet: string): unknown {
  const code = contractErrorCode(e);
  if (code === null || !(code in PASSKEY_ERRORS)) return asContractError(e);
  const text = e instanceof Error ? e.message : String(e);
  const own = new RegExp(
    `"failed account authentication with error",\\s*${wallet},\\s*Error\\(Contract, #(\\d+)\\)`,
  ).exec(text);
  const ownCode = own ? Number(own[1]) : 0;
  const known = PASSKEY_ERRORS[ownCode];
  return known
    ? new ContractError(ownCode, known.name, known.message)
    : new ContractError(code, `Error${code}`, "A contract refused this step, so nothing was sent.");
}
