// Only readiness GETs use this extended backoff. Never replay session creation or a write.
export async function checkReady(signal: AbortSignal) {
  const response = await fetch("/api/ready", {
    cache: "no-store",
    credentials: "omit",
    signal,
  });
  if (
    !response.ok ||
    !response.headers.get("content-type")?.includes("application/json")
  )
    return false;
  const data = await response.json();
  return data?.ok === true && data.mode === "review";
}
function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    if (signal.aborted) done();
  });
}
export async function waitForReview(cancel: AbortSignal) {
  const deadline = AbortSignal.any([cancel, AbortSignal.timeout(110000)]);
  for (let i = 0; i < 16 && !deadline.aborted; i++) {
    if (i) await pause(Math.min(8000, 1000 * 2 ** (i - 1)), deadline);
    if (deadline.aborted) break;
    try {
      const signal = AbortSignal.any([deadline, AbortSignal.timeout(35000)]);
      if (await checkReady(signal)) return !signal.aborted;
    } catch {
      /* A wake-up can temporarily return a gateway page or close the socket. */
    }
  }
  return false;
}
