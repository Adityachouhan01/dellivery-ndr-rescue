import { release } from "./release.js";
import { openReview } from "./database.js";
import { reviewApp } from "./ops/router.js";
async function boot() {
  const { origin, uri, key, port } = release(process.env);
  const store = await openReview(uri, key);
  let draining = false;
  const app = reviewApp(
    store.models,
    Buffer.from(key, "hex"),
    origin,
    async () => !draining && store.ready(),
  );
  const server = app.listen(port, "0.0.0.0", () => {
    const rev = process.env.RENDER_GIT_COMMIT ?? "";
    console.info(
      JSON.stringify({
        event: "review_listening",
        version: /^[0-9a-f]{40}$/.test(rev) ? rev.slice(0, 12) : "unknown",
        workers: false,
        effects: false,
      }),
    );
  });
  server.requestTimeout = 30000;
  function shutdown() {
    if (draining) return;
    draining = true;
    setTimeout(() => process.exit(1), 25000).unref();
    server.close(() => {
      void store.close().catch(() => {
        process.exitCode = 1;
      });
    });
  }
  server.on("error", () => {
    process.exitCode = 1;
    shutdown();
  });
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
boot().catch(() => {
  console.error("Review startup unavailable");
  process.exitCode = 1;
});
