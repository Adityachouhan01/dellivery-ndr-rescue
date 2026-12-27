import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { request } from "../src/services/api.js";
vi.mock("../src/runtime.js", () => ({ publicReview: true }));
beforeEach(() => {
  vi.stubGlobal("location", { pathname: "/customer" });
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("recovers one interrupted read", async () => {
  const get = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  vi.stubGlobal("fetch", get);
  const result = request("chat");
  await vi.runAllTimersAsync();
  expect(await result).toEqual({ ok: true });
  expect(get).toHaveBeenCalledTimes(2);
});
it("bounds retries even when a gateway keeps failing", async () => {
  const get = vi
    .fn()
    .mockImplementation(() =>
      Promise.resolve(new Response(null, { status: 502 })),
    );
  vi.stubGlobal("fetch", get);
  const result = expect(request("chat")).rejects.toMatchObject({ status: 502 });
  await vi.runAllTimersAsync();
  await result;
  expect(get).toHaveBeenCalledTimes(2);
});
it.each([401, 403, 429, 503])(
  "honors refusal or server retry advice (%s)",
  async (status) => {
    const get = vi.fn().mockResolvedValue(
      new Response(null, {
        status,
        headers: status === 503 ? { "Retry-After": "30" } : {},
      }),
    );
    vi.stubGlobal("fetch", get);
    await expect(request("chat")).rejects.toMatchObject({ status });
    expect(get).toHaveBeenCalledTimes(1);
  },
);
it.each(["start", "chat/demo/create", "chat/messages"])(
  "never resends %s",
  async (path) => {
    const send = vi.fn().mockRejectedValue(new TypeError("lost connection"));
    vi.stubGlobal("fetch", send);
    await expect(request(path, {})).rejects.toMatchObject({ status: 0 });
    expect(send).toHaveBeenCalledTimes(1);
  },
);
it("does not repeat a read after navigation", async () => {
  const c = new AbortController();
  const get = vi.fn().mockResolvedValue(new Response(null, { status: 504 }));
  vi.stubGlobal("fetch", get);
  const result = expect(
    request("chat", undefined, c.signal),
  ).rejects.toMatchObject({ status: 0 });
  await vi.advanceTimersByTimeAsync(100);
  c.abort();
  await vi.runAllTimersAsync();
  await result;
  expect(get).toHaveBeenCalledTimes(1);
});
