// Fail closed. Do not echo matches, file contents, credentials or matched lines.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { config } from "dotenv";
config({ quiet: true });
const git = (...args) =>
  execFileSync("git", args, { maxBuffer: 32 * 1024 * 1024 }).toString();
const files = git("ls-files", "-co", "--exclude-standard", "-z")
  .split("\0")
  .filter(Boolean);
const current = existsSync("work/phase9-access.txt")
  ? readFileSync("work/phase9-access.txt", "utf8").trim()
  : "";
const secrets = [
  process.env.MONGODB_URI,
  process.env.GROQ_API_KEY,
  process.env.TMS_API_KEY,
  process.env.REVIEW_DATA_KEY,
  process.env.REVIEW_MONGODB_URI,
  current,
].filter((v) => v && v.length > 7);
const outputs = existsSync("dist/assets")
  ? readdirSync("dist/assets")
      .map((f) => "dist/assets/" + f)
      .concat(["dist/index.html"])
  : [];
if (existsSync("dist-api"))
  for (const file of readdirSync("dist-api", { recursive: true }))
    if (file.endsWith(".js")) outputs.push("dist-api/" + file);
const logs = existsSync("work")
  ? readdirSync("work")
      .filter((f) => /\.(?:log|txt)$/.test(f) && f !== "phase9-access.txt")
      .map((f) => "work/" + f)
  : [];
let findings = 0,
  patterns = 0,
  examined = 0,
  historicalPaths = 0;
function check(path, body, section) {
  const text = body.toString("utf8");
  const exact = secrets.some((secret) => text.includes(secret));
  const hard =
    /gsk_[\w-]{32,}|-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|\b(?:ndr|demo)_(staff|customer|pair)=[a-f0-9]{64}|\b(?:TMS_API_KEY|GROQ_API_KEY)[ \t]*=[ \t]*[^\s"']{16,}/.test(
      text,
    );
  const uri = /mongodb(?:\+srv)?:\/\/[^\s/"@]+:[^\s/"@]+@/.test(text);
  if (exact || hard || uri) {
    findings++;
    console.error("Review required", section, path);
  }
  if (
    !path.endsWith("package-lock.json") &&
    /\b[6-9]\d{9}\b|[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(text)
  ) {
    patterns++;
    console.log("Review phone/email pattern", section, path);
  }
  examined++;
}
for (const file of [...files, ...outputs, ...logs]) {
  if (
    (/^(?:work|client-resources)\//.test(file) && !logs.includes(file)) ||
    /(^|\/)\.env(?!\.example)|\.(?:key|pem|jsonl)$/.test(file)
  )
    throw Error("Unexpected private path");
  check(file, readFileSync(file), "current");
}
for (const file of git(
  "diff",
  "--cached",
  "--name-only",
  "--diff-filter=ACMR",
  "-z",
)
  .split("\0")
  .filter(Boolean))
  check(file, git("show", ":" + file), "staged");
const commits = git("rev-list", "--all").trim().split("\n").filter(Boolean);
const seen = new Set();
for (const rev of commits) {
  for (const row of git("ls-tree", "-r", "-z", rev)
    .split("\0")
    .filter(Boolean)) {
    const [entry, path] = row.split("\t");
    const [, kind, id] = entry.split(" ");
    if (kind !== "blob") continue;
    historicalPaths++;
    if (
      /^(?:work|client-resources)\/|(^|\/)\.env(?!\.example)|\.(?:key|pem|jsonl)$/.test(
        path,
      )
    ) {
      findings++;
      console.log("Review historical private path", path);
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    check(
      path,
      execFileSync("git", ["cat-file", "blob", id], {
        maxBuffer: 32 * 1024 * 1024,
      }),
      "history",
    );
  }
}
console.log({
  files: files.length,
  outputs: outputs.length,
  logs: logs.length,
  commits: commits.length,
  historyBlobs: seen.size,
  examined,
  historicalPaths,
  patterns,
  findings,
});
if (findings) process.exitCode = 1;
