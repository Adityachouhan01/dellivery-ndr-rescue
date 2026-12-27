import { useState, useEffect } from "react";
import { request, Issue } from "../services/api.js";
const bus =
  typeof window !== "undefined" &&
  typeof BroadcastChannel !== "undefined" &&
  (location.pathname.startsWith("/review") || location.pathname === "/customer")
    ? new BroadcastChannel("review-refresh")
    : undefined;
if (bus) bus.onmessage = () => window.dispatchEvent(new Event("reload-data"));
export function refresh() {
  bus?.postMessage("refresh");
  window.dispatchEvent(new Event("reload-data"));
}
export function useData<T>(path: string, delay = 0) {
  const [state, set] = useState<{
    path: string;
    data?: T;
    error?: Issue;
    at?: number;
  }>({ path: "" });
  useEffect(() => {
    if (!path) return;
    let active = true,
      controller: AbortController,
      timer: number,
      backoff = delay;
    async function update() {
      clearTimeout(timer);
      controller?.abort();
      controller = new AbortController();
      const signal = controller.signal;
      try {
        const data = await request<T>(path, undefined, signal);
        if (!signal.aborted && active) {
          set({ path, data, at: Date.now() });
          backoff = delay;
        }
      } catch (e) {
        if (!signal.aborted && active) {
          set((old) => ({
            ...(old.path === path &&
            (e as Issue).status !== 401 &&
            (e as Issue).status !== 403
              ? old
              : {}),
            path,
            error: e as Issue,
          }));
          backoff = Math.min(30000, backoff * 2);
        }
      } finally {
        if (!signal.aborted && active && delay && !document.hidden)
          timer = window.setTimeout(update, backoff);
      }
    }
    function visible() {
      if (document.hidden) clearTimeout(timer);
      else void update();
    }
    void update();
    window.addEventListener("reload-data", update);
    document.addEventListener("visibilitychange", visible);
    return () => {
      active = false;
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("reload-data", update);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [path, delay]);
  return state.path === path ? state : { path };
}
