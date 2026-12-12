"use client";

import { useCallback, useEffect, useState } from "react";
import type { Market } from "./journey";

export type MarketStatus =
  { kind: "loading" } | { kind: "ready"; market: Market } | { kind: "error"; last: Market | null };

interface Wire {
  price: string;
  decimals: number;
  timestamp: number;
  readAt: number;
  source: string;
}

/** Polls the live oracle reading proxied by /api/market. */
export function useMarket(intervalMs = 30_000): {
  status: MarketStatus;
  refresh: () => Promise<void>;
} {
  const [status, setStatus] = useState<MarketStatus>({ kind: "loading" });

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/market", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const w = (await res.json()) as Wire;
      setStatus({
        kind: "ready",
        market: {
          price: BigInt(w.price),
          decimals: w.decimals,
          timestamp: w.timestamp,
          readAt: w.readAt,
          source: w.source,
        },
      });
    } catch {
      setStatus((s) => ({
        kind: "error",
        last: s.kind === "ready" ? s.market : s.kind === "error" ? s.last : null,
      }));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), intervalMs);
    return () => clearInterval(t);
  }, [refresh, intervalMs]);

  return { status, refresh };
}

export function useNow(tickMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), tickMs);
    return () => clearInterval(t);
  }, [tickMs]);
  return now;
}
