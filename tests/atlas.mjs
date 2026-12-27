import { config } from "dotenv";
import { restart } from "./restart.mjs";
config({ quiet: true });
const uri = process.env.MONGODB_URI;
if (!uri?.startsWith("mongodb+srv://")) {
  console.error(
    "Blocked: MONGODB_URI must be set privately for an Atlas SRV test.",
  );
  process.exitCode = 1;
} else {
  try {
    await restart(uri);
    console.log(
      "Atlas synthetic namespace: two process boots, read-back, duplicate rejection, identity STOP and tenant denial passed.",
    );
  } catch {
    console.error(
      "Atlas check failed. Verify SRV settings, IP access, test database permissions and availability.",
    );
    process.exitCode = 1;
  }
}
