const thb = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usdc = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** THB from minor units (satang). */
export function formatThb(minor: bigint | number): string {
  const n = typeof minor === "bigint" ? Number(minor) : minor;
  const sign = n < 0 ? "−" : "";
  return `${sign}฿${thb.format(Math.abs(n) / 100)}`;
}

/** Satang from a typed baht amount ("3,399.50"), or null when the text is not a valid amount. */
export function parseThb(text: string): bigint | null {
  const m = /^(\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.(\d{0,2}))?$/.exec(text.trim());
  if (!m) return null;
  const [, baht = "", satang = ""] = m;
  if (!baht && !satang) return null;
  return BigInt(baht.replaceAll(",", "")) * 100n + BigInt(satang.padEnd(2, "0"));
}

export function formatUsdc(amount: number): string {
  return `${usdc.format(amount)} USDC`;
}

export function formatPercent(bps: number): string {
  const sign = bps < 0 ? "−" : "";
  return `${sign}${(Math.abs(bps) / 100).toFixed(2)}%`;
}

/** Date and time in the viewer's zone (or `timeZone`), with the zone named: "8 Dec 2026, 18:08 GMT+5:30". */
export function formatDate(ms: number, timeZone?: string): string {
  const d = new Date(ms);
  const zone = timeZone ? { timeZone } : {};
  const date = d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...zone,
  });
  const time = d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZoneName: "short",
    ...zone,
  });
  return `${date}, ${time}`;
}

/** Time of day in the same zone as formatDate, for timelines on one screen. */
export function formatTime(ms: number, timeZone?: string): string {
  return new Date(ms).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    ...(timeZone ? { timeZone } : {}),
  });
}

export function ago(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return m === 1 ? "1 min ago" : `${m} min ago`;
  const h = Math.round(s / 3600);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(s / 86_400);
  return d === 1 ? "1 day ago" : `${d} days ago`;
}

export function shortId(id: string): string {
  return `${id.slice(0, 4)}…${id.slice(-4)}`;
}
