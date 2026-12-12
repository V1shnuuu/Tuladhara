// Thai PromptPay QR payloads (EMVCo merchant-presented format).
// Tag-length-value pairs; tag 29 carries the PromptPay proxy, tag 63 a
// CRC-16/CCITT-FALSE over everything up to and including "6304".

const PROMPTPAY_AID = "A000000677010111";

export type ProxyKind = "mobile" | "national-id" | "e-wallet";

export interface Recipient {
  scheme: "PromptPay";
  kind: ProxyKind;
  last4: string;
  holderName: string | null;
  country: "TH";
  currency: "THB";
  /**
   * The raw QR payload. It goes only to the server that pays it (ADR-010) and is never shown
   * or put on chain; the ledger holds a salted hash of it.
   */
  qr?: string;
}

export type ParseResult =
  | { ok: true; recipient: Recipient }
  | { ok: false; error: "invalid" | "unsupported"; country?: string };

export function crc16(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++)
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function readTlv(s: string): Map<string, string> | null {
  const out = new Map<string, string>();
  let i = 0;
  while (i < s.length) {
    if (i + 4 > s.length) return null;
    const tag = s.slice(i, i + 2);
    const lenText = s.slice(i + 2, i + 4);
    if (!/^\d\d$/.test(lenText)) return null;
    const len = Number(lenText);
    if (i + 4 + len > s.length) return null;
    out.set(tag, s.slice(i + 4, i + 4 + len));
    i += 4 + len;
  }
  return out;
}

const COUNTRY_NAMES: Record<string, string> = {
  VN: "Vietnam",
  PH: "the Philippines",
  MX: "Mexico",
  ID: "Indonesia",
  MY: "Malaysia",
  SG: "Singapore",
};

export function countryName(code: string): string {
  return COUNTRY_NAMES[code] ?? code;
}

export function parsePromptPay(raw: string): ParseResult {
  const s = raw.trim();
  if (s.length < 20 || !s.startsWith("000201")) return { ok: false, error: "invalid" };
  // The CRC field is always the last 8 characters: "6304" + four hex digits.
  // (Searching for "6304" would misfire when the checksum itself is 6304.)
  const crcAt = s.length - 8;
  if (s.slice(crcAt, crcAt + 4) !== "6304") return { ok: false, error: "invalid" };
  if (crc16(s.slice(0, crcAt + 4)) !== s.slice(crcAt + 4).toUpperCase())
    return { ok: false, error: "invalid" };
  const top = readTlv(s);
  if (!top) return { ok: false, error: "invalid" };
  const country = top.get("58");
  if (country && country !== "TH") return { ok: false, error: "unsupported", country };
  if (top.get("53") && top.get("53") !== "764")
    return { ok: false, error: "unsupported", country: country ?? "??" };
  const account = top.get("29");
  if (!account) return { ok: false, error: "invalid" };
  const sub = readTlv(account);
  if (!sub || sub.get("00") !== PROMPTPAY_AID) return { ok: false, error: "invalid" };
  const kinds: [string, ProxyKind][] = [
    ["01", "mobile"],
    ["02", "national-id"],
    ["03", "e-wallet"],
  ];
  for (const [tag, kind] of kinds) {
    const value = sub.get(tag);
    if (value && /^\d{13,15}$/.test(value)) {
      const name = top.get("59")?.trim();
      return {
        ok: true,
        recipient: {
          scheme: "PromptPay",
          kind,
          last4: value.slice(-4),
          holderName: name ? name : null,
          country: "TH",
          currency: "THB",
          qr: s,
        },
      };
    }
  }
  return { ok: false, error: "invalid" };
}

function tlv(tag: string, value: string): string {
  return tag + String(value.length).padStart(2, "0") + value;
}

/** Build a static PromptPay payload for a Thai mobile number (used by the sample button). */
export function buildPromptPay(mobile: string, holderName?: string): string {
  const digits = mobile.replace(/\D/g, "").replace(/^0/, "");
  const proxy = ("0066" + digits).padStart(13, "0");
  let body =
    tlv("00", "01") +
    tlv("01", "11") +
    tlv("29", tlv("00", PROMPTPAY_AID) + tlv("01", proxy)) +
    tlv("53", "764") +
    tlv("58", "TH");
  if (holderName) body += tlv("59", holderName);
  body += "6304";
  return body + crc16(body);
}
