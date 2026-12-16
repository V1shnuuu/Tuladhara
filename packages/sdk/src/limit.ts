// Public RPC servers refuse bursts ("preflight queue full"), so reads that fan out are run a few at
// a time and retried when the server says it is busy.

/** Like `Promise.all(items.map(fn))`, but with at most `limit` calls in flight. Keeps the order. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const BUSY = /queue full|retry later|too many requests|\b429\b/i;

/** Run `fn`, waiting and trying again only when the error says the server is busy. */
export async function retryBusy<T>(fn: () => Promise<T>, tries = 4, waitMs = 400): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const text = e instanceof Error ? e.message : JSON.stringify(e);
      if (attempt >= tries || !BUSY.test(text)) throw e;
      await new Promise((r) => setTimeout(r, waitMs * attempt));
    }
  }
}
