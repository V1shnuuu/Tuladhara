// Abuse limits for the operator endpoint. The operator pays every fee, so a
// public deployment must not let one client (or everyone together) drain it.
// State is per server instance: on serverless hosting each instance keeps its
// own counts, which still bounds the damage per instance.

/** Sliding-window counter: at most `limit` hits per `windowMs` per key. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Record a hit for `key` if allowed. Returns ms to wait when refused, else 0. */
  take(key: string): number {
    const t = this.now();
    const recent = (this.hits.get(key) ?? []).filter((at) => t - at < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return this.windowMs - (t - recent[0]!);
    }
    recent.push(t);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) this.prune(t);
    return 0;
  }

  private prune(t: number): void {
    for (const [k, v] of this.hits)
      if (v.every((at) => t - at >= this.windowMs)) this.hits.delete(k);
  }
}

/** First address in X-Forwarded-For (set by the hosting proxy), else a shared bucket. */
export function clientKey(headers: Headers): string {
  return (
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || "local"
  );
}

/**
 * Browsers send Origin on every POST from fetch. Require it to match the host
 * the request was sent to, so other sites cannot drive the operator through a
 * visitor's browser and casual scripts have to try harder.
 */
export function sameOrigin(headers: Headers): boolean {
  const origin = headers.get("origin");
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** A payment is only worth escrowing while its quote could still be fresh. */
export const MAX_OPEN_AGE_SECS = 15 * 60;

export function freshEnough(openedAt: bigint | number, nowSecs: number): boolean {
  return nowSecs - Number(openedAt) <= MAX_OPEN_AGE_SECS;
}
