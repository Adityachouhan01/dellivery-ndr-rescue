import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
export function isolated(uri) {
  return {
    APP_MODE: "foundation",
    MONGODB_URI: uri,
    TEST_DB_NAME: "ndr_phase5_test_" + randomBytes(8).toString("hex"),
    TEST_DATA_KEY: randomBytes(32).toString("hex"),
  };
}
export async function restart(uri, agent = false) {
  const settings = isolated(uri);
  for (const phase of ["before", "after"]) {
    const env = { ...settings };
    for (const k of [
      "PATH",
      "SystemRoot",
      "TEMP",
      "TMP",
      "HOME",
      "USERPROFILE",
      "LOCALAPPDATA",
    ])
      if (process.env[k]) env[k] = process.env[k];
    const proc = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "tests/backend.mjs",
        phase,
        agent ? "agent" : "storage",
      ],
      { env, windowsHide: true, stdio: "ignore", timeout: 120000 },
    );
    const [code] = await once(proc, "exit");
    if (code !== 0) throw Error(phase + " backend process failed");
  }
}
