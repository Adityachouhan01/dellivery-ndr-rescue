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
  const abort = AbortSignal.timeout(
    path === "chat/messages" || (trial && path === "start") ? 75000 : 20000,
  );
  const r = await fetch("/api/" + (trial ? "review/" : "") + path, {
    method,
    cache: "no-store",
    signal: signal ? AbortSignal.any([abort, signal]) : abort,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => {
    throw new Issue(0);
  });
  if (!r.ok) {
    if (r.status === 401 && path.startsWith("ops/"))
      window.dispatchEvent(new Event("expired"));
    throw new Issue(r.status);
  }
  return r.json().catch(() => {
    throw new Issue(0);
  });
}
export function query(params: Record<string, string>) {
  return new URLSearchParams(
    Object.entries(params).filter(([, v]) => !!v),
  ).toString();
}
