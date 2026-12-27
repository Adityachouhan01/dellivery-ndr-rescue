import { it, expect } from "vitest";
import { binding, reader, retryAfter, type Transport } from "../server/tms.js";
import { choose, type Budget } from "../server/budget.js";
import { policy } from "../server/ingestion.js";
const row = {
  ndr_id: "n",
  awb: "a",
  brand: "fixture",
  reason_code: "ADDRESS_ISSUE",
  attempt_no: 1,
  attempted_at: "2026-12-25T00:00:00Z",
  payment_mode: "COD",
  customer: { phone: "0000000000" },
};
const page = { page: 1, per_page: 5, next_page: null, total: 1, data: [row] };
function mock(send: Transport) {
  const waits: number[] = [],
    cool: number[] = [];
  let slots = 0;
  const budget: Budget = {
    acquire: async (_, signal) => {
      signal.throwIfAborted();
      slots++;
      return async () => {};
    },
    cool: async (ms) => {
      cool.push(ms);
    },
  };
  const api = reader(send, budget, 20, async (ms) => {
    waits.push(ms);
  });
  return { budget, api, waits, cool, slots: () => slots };
}
it("strips unnecessary fields and accepts missing optional fields", async () => {
  const { api } = mock(async () => ({
    status: 200,
    data: { ...page, data: [{ ...row, address: "canary" }] },
  }));
  expect(await api.list(1, 5, "open")).toEqual(page);
});
it.each([401, 403, 404, 422])(
  "does not replay permanent %i",
  async (status) => {
    const { api, slots } = mock(async () => ({
      status,
      data: { error: { message: "canary" } },
    }));
    await expect(api.list(1, 5, "open")).rejects.toThrow(
      status === 404 ? "missing" : status === 422 ? "invalid" : "auth",
    );
    expect(slots()).toBe(1);
  },
);
it("requires a nonempty private credential", () => {
  expect(() => binding(Buffer.alloc(32), "")).toThrow();
});
it("charges attempts for network failure, 500, 429 and eventual success", async () => {
  let n = 0;
  const { api, slots, cool, waits } = mock(async () => {
    n++;
    if (n === 1) throw Error("timeout");
    if (n === 2) return { status: 500, data: {} };
    if (n === 3) return { status: 429, retry: "3", data: {} };
    return { status: 200, data: page };
  });
  await api.list(1, 5, "open");
  expect(slots()).toBe(4);
  expect(cool).toEqual([3000]);
  expect(waits[0]).toBeGreaterThanOrEqual(1000);
  expect(waits[1]).toBeGreaterThanOrEqual(2000);
  expect(retryAfter(new Date(Date.now() + 8000).toUTCString())).toBeGreaterThan(
    5000,
  );
  expect(retryAfter("invalid")).toBeGreaterThanOrEqual(60000);
});
it("bounds malformed retries and detects cancellation", async () => {
  const { api, slots } = mock(async () => ({
    status: 200,
    data: { ...page, data: [{}] },
  }));
  await expect(api.list(1, 5, "open")).rejects.toThrow("schema");
  expect(slots()).toBe(4);
  await expect(api.list(1, 5, "open", AbortSignal.abort())).rejects.toThrow(
    "deadline",
  );
});
it("checks exact AWB, ambiguity, page progress and local PIN", async () => {
  const { api } = mock(async () => ({ status: 200, data: page }));
  await expect(api.lookup("b")).rejects.toThrow("ambiguous");
  await expect(api.list(2, 5, "open")).rejects.toThrow("pagination");
  await expect(api.pincode("000000")).rejects.toThrow("invalid");
});
it("never treats unknown history or an outage as eligibility", () => {
  expect(policy(false, undefined)).toBe("unknown");
  expect(policy(false, "eligible", false)).toBe("unavailable");
  expect(policy(true, "eligible")).toBe("suppressed");
  expect(policy(false, "eligible")).toBe("eligible");
});
it("reserves every fifth contested slot for polling except STOP", () => {
  const tickets = (["confirm", "poll", "stop"] as const).map((priority) => ({
    priority,
    id: priority,
    expires: new Date(),
  }));
  expect(choose(tickets, 4)?.id).toBe("stop");
  expect(choose(tickets.slice(0, 2), 4)?.id).toBe("poll");
  expect(choose(tickets.slice(0, 2), 3)?.id).toBe("confirm");
});
it("handles the observed single-result AWB envelope", async () => {
  const { api } = mock(async () => ({
    status: 200,
    data: { ...page, per_page: 1 },
  }));
  expect(await api.lookup("a")).toEqual(row);
});
it("validates a generated 2000-row workload across 40 pages without network", async () => {
  const { api } = (() => {
    const { budget } = mock(async () => {
      throw Error();
    });
    return {
      api: reader(async (_, q) => {
        const n = Number(q.page);
        return {
          status: 200,
          data: {
            data: Array.from({ length: 50 }, (_, i) => ({
              ...row,
              ndr_id: "event-" + ((n - 1) * 50 + i),
            })),
            per_page: 50,
            page: n,
            next_page: n === 40 ? null : n + 1,
            total: 2000,
          },
        };
      }, budget),
    };
  })();
  const ids = new Set<string>();
  let n: number | null = 1;
  while (n !== null) {
    const p = await api.list(n, 50, "open");
    for (const x of p.data) ids.add(x.ndr_id);
    n = p.next_page;
  }
  expect(ids.size).toBe(2000);
  expect(api.stats.requests).toBe(40);
});
it("bounds retries when every attempt times out", async () => {
  const { api, slots } = mock(async () => {
    throw Error("timeout");
  });
  await expect(api.list(1, 5, "open")).rejects.toThrow("temporary");
  expect(slots()).toBe(4);
});
