// Offline browser regression against dist. No live credentials, DNS or backend.
import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  let probes = 0,
    writes = 0,
    online = false,
    errors = 0;
  page.on("pageerror", () => errors++);
  await page.clock.install();
  await page.route("**/*", (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    if (path === "/api/ready") {
      probes++;
      assert.equal(req.method(), "GET");
      return online
        ? route.fulfill({ json: { ok: true, mode: "review" } })
        : route.fulfill({ status: 502, body: "Gateway unavailable" });
    }
    if (path === "/api/review/start") {
      writes++;
      assert.equal(req.method(), "POST");
      return route.fulfill({ status: 503, body: "Unavailable" });
    }
    assert(!path.startsWith("/api/"));
    return route.fulfill({
      path: /^\/assets\/[\w.-]+$/.test(path)
        ? "dist" + path
        : "dist/index.html",
    });
  });
  await page.goto("https://review.invalid/review?fresh=1");
  await page.getByText("Connecting to the workspace").waitFor();
  for (let n = 0; n < 16; n++) {
    await page.clock.fastForward(9000);
    await page.waitForTimeout(120);
    if (await page.locator(".gateRetry").isVisible()) break;
  }
  await page.locator(".gateRetry").waitFor({ timeout: 3000 });
  assert.equal(writes, 0);
  assert(probes >= 2 && probes <= 16);
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  console.log("Offline timeout, mobile layout and no premature writes passed");
  online = true;
  await page.locator(".gateRetry").click();
  await page.getByText("Service temporarily unavailable.").waitFor();
  await page.clock.fastForward(90000);
  assert.equal(writes, 1);
  assert(!page.url().includes("fresh"));

  online = false;
  const last = probes;
  await page.goto("https://review.invalid/customer/");
  await page.getByText("Connecting to the workspace").waitFor();
  assert.equal(new URL(page.url()).pathname, "/customer");
  await page.waitForTimeout(250);
  online = true;
  await page.clock.fastForward(12000);
  await page
    .getByText("Service temporarily unavailable.")
    .waitFor({ timeout: 5000 });
  assert(probes >= last + 2);
  assert.equal(writes, 2);
  console.log(
    "Automatic recovery after transient 502 and normalized deep link passed",
  );
  assert.equal(errors, 0);
  console.log(
    "Manual recovery, consumed fresh request and no POST replay passed",
  );
} finally {
  await browser.close();
}
