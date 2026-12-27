import { readFileSync } from "node:fs";
const { rewrites } = JSON.parse(readFileSync("vercel.json", "utf8"));
const target = process.env.REVIEW_API_ORIGIN;
if (
  !/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(target ?? "") ||
  rewrites[0].source !== "/api/ready" ||
  rewrites[0].destination !== target + "/ready" ||
  rewrites[1].source !== "/api/:path*" ||
  rewrites[1].destination !== target + "/api/:path*"
)
  throw Error(
    "Verify the owned Render origin against vercel.json before deploying",
  );
