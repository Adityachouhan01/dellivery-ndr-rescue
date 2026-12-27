import { afterEach, expect, it, vi } from "vitest";
import { waitForReview } from "../src/services/readiness.js";
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("waits out a cold gateway and validates review mode before opening", async () => {
  vi.useFakeTimers();
  const get = vi
    .fn()
    .mockRejectedValueOnce(Error("socket"))
    .mockResolvedValueOnce(new Response("bad", { status: 502 }))
    .mockResolvedValueOnce(new Response("<html>"))
    .mockResolvedValueOnce(Response.json({ ok: true, mode: "demo" }))
    .mockResolvedValueOnce(Response.json({ ok: true, mode: "review" }));
  vi.stubGlobal("fetch", get);
  const result = waitForReview(new AbortController().signal);
  await vi.runAllTimersAsync();
  expect(await result).toBe(true);
  expect(get).toHaveBeenCalledTimes(5);
  for (const [url, options] of get.mock.calls) {
    expect(url).toBe("/api/ready");
    expect(options.credentials).toBe("omit");
    expect(options.method ?? "GET").toBe("GET");
    expect(options.cache).toBe("no-store");
  }
});
it("does not keep retrying an unavailable database forever", async () => {
  vi.useFakeTimers();
  const get = vi
    .fn()
    .mockImplementation(() =>
      Promise.resolve(
        Response.json({ ok: false, mode: "review" }, { status: 503 }),
      ),
    );
  vi.stubGlobal("fetch", get);
  const result = waitForReview(new AbortController().signal);
  await vi.runAllTimersAsync();
  expect(await result).toBe(false);
  expect(get.mock.calls.length).toBeLessThanOrEqual(16);
});
it("stops a pending wait when the visitor navigates away", async () => {
  const c = new AbortController();
  const get = vi.fn().mockResolvedValue(new Response("", { status: 503 }));
  vi.stubGlobal("fetch", get);
  const result = waitForReview(c.signal);
  c.abort();
  expect(await result).toBe(false);
  expect(get).toHaveBeenCalledTimes(1);
});
