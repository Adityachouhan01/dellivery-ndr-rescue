import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const b = await chromium.launch({ channel: "chrome" }),
  url = "http://127.0.0.1:5199",
  dir = "work/phase11/";
mkdirSync(dir, { recursive: true });
const stats = {
  samples: [],
  pageErrors: 0,
  consoleErrors: 0,
  failed: 0,
  aborted: 0,
  rejected: 0,
};
try {
  const page = await b.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(15000);
  page.on("pageerror", () => stats.pageErrors++);
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().includes("401"))
      stats.consoleErrors++;
  });
  page.on("requestfailed", (r) => {
    if (r.failure().errorText.includes("ABORTED")) stats.aborted++;
    else stats.failed++;
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && r.status() !== 401) stats.rejected++;
  });
  async function check(name, path, selector) {
    const start = performance.now();
    await page.goto(url + path);
    await page.locator(selector).first().waitFor();
    const ready = Math.round(performance.now() - start);
    await page.waitForTimeout(500);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      name,
    );
    stats.samples.push({ name, ready });
    await page.screenshot({ path: dir + name + ".png", fullPage: true });
  }
  await check("landing", "/", ".startPick");
  await check("signin", "/login", "input");
  await check("picker", "/review/scenarios", ".allow11");
  page.once("dialog", (d) => d.dismiss());
  await page.getByText("Start a new demo", { exact: true }).click();
  assert(page.url().endsWith("scenarios"));
  await check("portal", "/customer", ".demo10 .time11");
  await check("inbox", "/review", ".operate");
  await page.setViewportSize({ width: 820, height: 1050 });
  await check("tablet", "/review/ops/shipments", "tbody a");
  await page.setViewportSize({ width: 360, height: 800 });
  await check("mobile", "/customer", ".demo10");
  await check("mobile-picker", "/review/scenarios", ".allow11");
  await check("mobile-inbox", "/review", ".threadtop");
  console.log(stats);
  writeFileSync(
    "evals/results/browser11.json",
    JSON.stringify(stats, null, 2) + "\n",
  );
  assert.equal(
    stats.pageErrors + stats.consoleErrors + stats.rejected + stats.failed,
    0,
  );
} finally {
  await b.close();
}
