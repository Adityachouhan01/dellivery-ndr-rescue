import { config as load } from "dotenv";
import { boot } from "./runtime.js";
load({ quiet: true });
try {
  const service = await boot(process.env);
  console.log("Loopback API", service.info);
  const shutdown = () => {
    service.close().catch(() => {
      console.error("Shutdown failed");
      process.exitCode = 1;
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
} catch {
  console.error(
    "Startup refused. Check mode, disabled effects, loopback settings and isolated database readiness.",
  );
  process.exitCode = 1;
}
