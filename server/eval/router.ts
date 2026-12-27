import { limit, hash } from "../security.js";
import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
const begin = z.strictObject({
  awb: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  tms_api_key: z.string().min(1).max(512),
});
const message = z.strictObject({ text: z.string().trim().min(1).max(800) });
const replies = z.array(z.strictObject({ text: z.string().min(1).max(800) }));
export interface Handler {
  start(
    input: z.infer<typeof begin>,
  ): Promise<{ messages: unknown; turn: (text: string) => Promise<unknown> }>;
}
async function bounded<T>(fn: Promise<T>) {
  let handle: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      fn,
      new Promise<never>((_, reject) => {
        handle = setTimeout(() => reject(Error("Deadline")), 75000);
      }),
    ]);
  } finally {
    clearTimeout(handle);
  }
}
export function evaluator(handler?: Handler) {
  const router = Router();
  router.use(limit(120));
  let starting = 0;
  const sessions = new Map<
    string,
    { expires: number; turn: (text: string) => Promise<unknown> }
  >();
  router.post("/conversations", limit(20), async (req, res) => {
    if (!handler)
      return res.status(503).json({ error: "Live TMS unavailable" });
    for (const [id, s] of sessions)
      if (s.expires <= Date.now()) sessions.delete(id);
    if (sessions.size + starting >= 128) return res.sendStatus(429);
    const p = begin.safeParse(req.body);
    if (!p.success) return res.sendStatus(400);
    try {
      starting++;
      const result = await bounded(handler.start(p.data)),
        messages = replies.parse(result.messages),
        conversation_id = randomUUID();
      sessions.set(hash(conversation_id), {
        expires: Date.now() + 1800000,
        turn: result.turn,
      });
      return res.json({ conversation_id, messages });
    } catch {
      return res.sendStatus(503);
    } finally {
      starting--;
    }
  });
  router.post("/conversations/:id/messages", async (req, res) => {
    if (!handler)
      return res.status(503).json({ error: "Live TMS unavailable" });
    const session = sessions.get(hash(req.params.id));
    if (!session || session.expires <= Date.now()) return res.sendStatus(404);
    const p = message.safeParse(req.body);
    if (!p.success) return res.sendStatus(400);
    try {
      return res.json({
        messages: replies.parse(await bounded(session.turn(p.data.text))),
      });
    } catch {
      return res.sendStatus(503);
    }
  });
  return router;
}
