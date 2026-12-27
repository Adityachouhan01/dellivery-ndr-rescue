import { headers, limit } from "./security.js";
import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
import pino from "pino";
import { z } from "zod";

export function safeLogger(destination?: pino.DestinationStream) {
  const logger = pino(
    {
      base: null,
      redact: {
        paths: [
          "req",
          "headers",
          "body",
          "password",
          "token",
          "customer",
          "address",
          "text",
          "err",
        ],
        remove: true,
      },
    },
    destination,
  );
  // Project into a closed set of fields, including for driver and parser exceptions.
  return ({ status }: { status: number }) =>
    logger.warn(
      { status: Number.isInteger(status) ? status : 500 },
      "Request failed",
    );
}
const warn = safeLogger();
export function httpBase(
  origin: string,
  mode: "review" | "synthetic" | "foundation",
  ready: () => Promise<boolean>,
) {
  const app = express();
  headers(app);

  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (req.headers.origin && req.headers.origin !== origin) {
      res.sendStatus(403);
      return;
    }
    next();
  });
  app.use("/api", limit(480));
  app.use(cors({ origin }), express.json({ limit: "8kb" }));
  app.get("/health", (_, res) => res.json({ ok: true, mode }));
  app.get("/ready", async (_, res) => {
    let ok = false;
    try {
      ok = await ready();
    } catch {
      ok = false;
    }
    res.status(ok ? 200 : 503).json({ ok, mode });
  });
  return app;
}
export const errors: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  const status =
    err instanceof z.ZodError || err?.status === 400
      ? 400
      : err?.status === 413
        ? 413
        : err?.status === 415
          ? 415
          : 500;
  warn({ status });
  res.status(status).json({
    error: status === 500 ? "Service unavailable" : "Check your input",
  });
};
export function finish(app: express.Express) {
  app.use((_req, res) => res.status(404).json({ error: "Not found" }));
  app.use(errors);
  return app;
}
