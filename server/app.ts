import { limit, localOnly } from "./security.js";
import { evaluator } from "./eval/router.js";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { httpBase, finish } from "./http.js";
import { seed, metrics, act } from "./demo.js";
export function createApp(
  origin = "http://127.0.0.1:5173",
  evaluation = false,
  rows = seed(),
  clock: () => number = Date.now,
  id: () => string = randomUUID,
) {
  localOnly(process.env);
  const app = httpBase(origin, "synthetic", async () => true),
    sessions = new Map<string, number>(),
    brands: Record<string, string> = Object.fromEntries(
      rows.map((r) => [r.brand, "Delivery support"]),
    );
  if (evaluation) app.use("/api/eval", evaluator());
  app.post("/api/login", limit(8), (req, res) => {
    // Explicit entry to disposable, synthetic data. This cannot authorize the workspace.
    z.strictObject({ demo: z.literal(true) }).parse(req.body);
    for (const [old, expires] of sessions)
      if (expires <= clock()) sessions.delete(old);
    if (sessions.size >= 128) return res.sendStatus(429);
    const token = id();
    sessions.set(token, clock() + 8 * 60 * 60 * 1000);
    res.json({ token });
  });
  app.use("/api/demo", (req, res, next) => {
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1] || "";
    if ((sessions.get(token) ?? 0) <= clock()) {
      sessions.delete(token);
      res.sendStatus(401);
      return;
    }
    if (req.path === "/logout" && req.method === "POST") {
      sessions.delete(token);
      res.sendStatus(204);
      return;
    }
    next();
  });
  app.get("/api/demo", (_, res) =>
    res.json({ rows, metrics: metrics(rows), brands }),
  );
  app.post("/api/demo/brand", (req, res) => {
    const { brand, label } = z
      .strictObject({
        brand: z.string(),
        label: z.string().trim().min(2).max(32),
      })
      .parse(req.body);
    if (!Object.hasOwn(brands, brand)) {
      res.sendStatus(404);
      return;
    }
    brands[brand] = label;
    res.sendStatus(204);
  });
  app.post("/api/demo/:awb", (req, res) => {
    const row = rows.find((r) => r.awb === req.params.awb);
    if (!row) {
      res.sendStatus(404);
      return;
    }
    const { action, text } = z
      .strictObject({
        action: z.enum(["takeover", "customer", "agent"]),
        text: z.string().trim().max(800).default(""),
      })
      .parse(req.body);
    if (action !== "takeover" && !text) {
      res.sendStatus(400);
      return;
    }
    if (!act(row, action, text)) {
      res.status(409).json({
        error:
          "Check conversation status and avoid payment details or promises.",
      });
      return;
    }
    res.sendStatus(204);
  });
  return finish(app);
}
