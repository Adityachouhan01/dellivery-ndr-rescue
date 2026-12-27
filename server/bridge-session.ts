import express from "express";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { once } from "node:events";
import type { BrowserContext } from "playwright";
import type { Store } from "./database.js";
import type { controlled } from "./controlled.js";
import { workspace } from "./ops/router.js";
import { stop } from "./agent/intents.js";
import { normalize } from "./agent/privacy.js";
import { allowed, ist } from "./agent/rules.js";
import { verified } from "./execution.js";
import type { Write } from "./ledger.js";

type Live = ReturnType<typeof controlled>;
export async function browserSession(
  server: Server,
  ctx: BrowserContext,
  db: Pick<Store, "models" | "ready">,
  key: Buffer,
  subject: string,
  signal: AbortSignal,
  live: Live,
  entry: Awaited<ReturnType<Live["browserCase"]>>,
  stage: (name: string) => void,
) {
  const { tenant, api } = live,
    { id } = entry,
    m = db.models;
  const day = [1, 2, 3]
    .map((d) => ist(Date.now(), d))
    .find((d) => allowed(d, Date.now()))!;
  const text = day + " morning";
  const code = randomBytes(32).toString("base64url");
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error();
  const origin = "http://127.0.0.1:" + addr.port;
  const app = workspace(
    m,
    tenant,
    key,
    {
      mode: "controlled",
      subject,
      id,
      code,
      async submit(input) {
        const stopping = stop(normalize(input.text));
        if (!stopping) {
          signal.throwIfAborted();
          if (!(
            (input.text === text &&
              input.version === 1 &&
              input.revision === 0) ||
            (input.text === "yes" &&
              input.version === 2 &&
              input.revision === 1)
          ))
            throw Error("Outside scope");
        }
        await entry.submit(input);
      },
    },
    origin,
    db.ready,
  );
  app.use(express.static(resolve("dist"), { index: false }));
  app.get(["/ops", "/chat", "/ops/inbox/:id"], (_, res) =>
    res.sendFile(resolve("dist/index.html")),
  );
  server.on("request", app);
  stage("operator");
  const login = await ctx.request.post(origin + "/api/session", {
    headers: { Origin: origin },
    data: { code },
  });
  if (login.status() !== 200) throw Error();
  const page = await ctx.newPage();
  page.setDefaultTimeout(35000);
  await page.goto(origin + "/ops");
  await page.getByRole("button", { name: "Customer view" }).click();
  stage("proposal");
  await page.getByLabel("Message", { exact: true }).fill(text);
  await page.getByLabel("Send message").click();
  await page.getByRole("button", { name: "Confirm change" }).waitFor();
  if (
    (await m.actions.exists({ tenant, conversationId: id })) ||
    api.stats.mutation !== 0
  )
    throw Error();
  stage("confirmation");
  await page.getByRole("button", { name: "Confirm change" }).click();
  await page
    .locator(".result")
    .filter({ hasText: "Verified sandbox" })
    .waitFor({ timeout: 70000 });
  stage("timeline");
  await page.getByLabel("Back to inbox").click();
  await page.getByText(/TMS verified · REATTEMPT_SCHEDULED/).waitFor();
  await page.getByText("TMS read-back verified", { exact: true }).waitFor();
  const record = { tenant, conversationId: id };
  const a = await m.actions
    .findOne({ ...record, kind: "reattempt", state: "VERIFIED", attempts: 1 })
    .orFail();
  for (const kind of ["CONFIRMATION", "TMS_ATTEMPT", "TMS_VERIFIED"])
    if ((await m.timeline.countDocuments({ ...record, kind })) !== 1)
      throw Error();
  stage("independent read");
  const target: Write = {
    kind: "reattempt",
    body: { date: day, slot: "morning", note: "" },
  };
  const after = await entry.read();
  if (
    !verified(target, Number(a.get("baseline")), after) ||
    Number(api.stats.mutation) !== 1
  )
    throw Error();
  return page;
}
