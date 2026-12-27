import { once } from "node:events";
import { config, diagnostics } from "./config.js";
import { createApp } from "./app.js";
import { seed } from "./demo.js";
import { advance } from "./reminders.js";
import { openDatabase } from "./database.js";
import { finish, httpBase } from "./http.js";

export async function boot(input: NodeJS.ProcessEnv, ephemeral = false) {
  const settings = config(input);
  const db =
    settings.mode === "foundation"
      ? await openDatabase(settings.db)
      : undefined;
  const rows = db ? undefined : seed();
  const app = db
    ? finish(httpBase(settings.origin, "foundation", db.ready))
    : createApp(settings.origin, false, rows);
  const server = app.listen(ephemeral ? 0 : settings.port, "127.0.0.1");
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  try {
    await once(server, "listening");
  } catch (error) {
    await db?.close();
    throw error;
  }
  const timer = rows
    ? setInterval(() => advance(rows), 30000).unref()
    : undefined;
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Missing port");
  let closing: Promise<void> | undefined;
  function close() {
    return (closing ??= (async () => {
      clearInterval(timer);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db?.close();
    })());
  }
  return { db, port: address.port, info: diagnostics(settings), close };
}
