// Stops a draft's paid calls when the traveler cancels it or closes the page.
// A draft makes its AI and Places calls from many classes, so the signal travels
// with the async work instead of through every function, and each place that sends
// a paid request goes through stoppableFetch().

import { AsyncLocalStorage } from "node:async_hooks";
import type { Response as ExpressResponse } from "express";

const current = new AsyncLocalStorage<AbortSignal>();

/** Run `work`; once `signal` aborts, no stoppableFetch() inside it is sent. */
export const untilCancelled = <T>(signal: AbortSignal, work: () => T): T =>
  current.run(signal, work);

export const throwIfCancelled = () => current.getStore()?.throwIfAborted();

/** fetch() that is never sent after a cancel, and is dropped if one comes meanwhile. */
export async function stoppableFetch(
  url: Parameters<typeof fetch>[0],
  init?: RequestInit,
): Promise<Response> {
  const signal = current.getStore();
  if (!signal) return fetch(url, init);
  signal.throwIfAborted();
  return fetch(url, {
    ...init,
    signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
  });
}

/** Aborts when the browser goes away before it has been answered. */
export function whenClosed(res: ExpressResponse): AbortSignal {
  const gone = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) gone.abort();
  });
  return gone.signal;
}
