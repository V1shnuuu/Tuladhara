const thb = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usdc = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** THB from minor units (satang). */
export function formatThb(minor: bigint | number): string {
  const n = typeof minor === "bigint" ? Number(minor) : minor;
  const sign = n < 0 ? "−" : "";
  return `${sign}฿${thb.format(Math.abs(n) / 100)}`;
}

export function formatUsdc(amount: number): string {
  return `${usdc.format(amount)} USDC`;
}

export function formatPercent(bps: number): string {
  const sign = bps < 0 ? "−" : "";
  return `${sign}${(Math.abs(bps) / 100).toFixed(2)}%`;
}

export function formatDate(ms: number): string {
  const d = new Date(ms);
  const date = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC", hour12: false });
  return `${date}, ${time} UTC`;
}

export function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

export function ago(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s ago`;
  const m = Math.round(seconds / 60);
  return m === 1 ? "1 min ago" : `${m} min ago`;
}

export function shortId(id: string): string {
  return `${id.slice(0, 4)}…${id.slice(-4)}`;
}
