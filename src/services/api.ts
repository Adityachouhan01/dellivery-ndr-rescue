import { publicReview } from "../runtime.js";
export class Issue extends Error {
  constructor(public status: number) {
    super(
      (
        {
          400: "Please check your input.",
          401: "Session expired. Sign in again.",
          403: "This session has no access.",
          404: "Record unavailable.",
          409: "The case changed or is restricted. Refresh and review before retrying.",
          429: "Request limit reached. Wait a minute before retrying.",
          503: "Service temporarily unavailable.",
        } as Record<number, string>
      )[status] ?? "Connection interrupted. Refresh to check the latest state.",
    );
  }
}
export async function request<T>(
  path: string,
  body?: object,
  signal?: AbortSignal,
  method = body ? "POST" : "GET",
): Promise<T> {
  const trial =
    typeof location !== "undefined" &&
    (location.pathname.startsWith("/review") ||
      location.pathname === "/customer");
  const hosted = trial && publicReview;
  const retryable = hosted && method === "GET" && body === undefined;
  const timeout =
    path === "chat/messages" || (trial && path === "start")
      ? 75000
      : hosted
        ? 45000
        : 20000;
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw new Issue(0);
    const abort = AbortSignal.timeout(timeout);
    try {
      const r = await fetch("/api/" + (trial ? "review/" : "") + path, {
        method,
        cache: "no-store",
        signal: signal ? AbortSignal.any([abort, signal]) : abort,
        headers: body ? { "Content-Type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!r.ok) {
        if (r.status === 401 && path.startsWith("ops/"))
          window.dispatchEvent(new Event("expired"));
        if (r.headers.has("retry-after") || ![502, 503, 504].includes(r.status))
          throw new Issue(r.status);
        if (!retryable || attempt) throw new Issue(r.status);
      } else {
        return await r.json();
      }
    } catch (err) {
      if (err instanceof Issue) throw err;
      if (!retryable || attempt || signal?.aborted) throw new Issue(0);
    }
    // Only one additional read. Never replay session creation or commands.
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}
export function query(params: Record<string, string>) {
  return new URLSearchParams(
    Object.entries(params).filter(([, v]) => !!v),
  ).toString();
}
