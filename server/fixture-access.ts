import { readFileSync } from "node:fs";
import { z } from "zod";
import { createHmac, createDecipheriv } from "node:crypto";
export function credential(master: Buffer, role: "direct" | "evaluator") {
  const blob = readFileSync("work/phase8-" + role + ".key");
  const key = createHmac("sha256", master)
    .update("phase8:" + role)
    .digest();
  const d = createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12));
  d.setAuthTag(blob.subarray(-16));
  return z
    .string()
    .min(8)
    .parse(
      JSON.parse(
        Buffer.concat([d.update(blob.subarray(12, -16)), d.final()]).toString(),
      ).api_key,
    );
}
