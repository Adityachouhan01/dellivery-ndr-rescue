import { chromium } from "playwright";
import { readFileSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { customer } from "./customer.e2e.js";
const origin = "http://127.0.0.1:5199";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors: string[] = [];
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 990 },
  });
  page.setDefaultTimeout(8500);
  page.on("pageerror", (e) => errors.push(e.name));
  const snap = async (name: string) => {
    await page.waitForTimeout(380);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      "overflow " + name,
    );
    await page.screenshot({ path: "work/phase9-shots/" + name + ".png" });
    console.log("OK", name);
  };
  mkdirSync("work/phase9-shots", { recursive: true });
  await page.goto(origin + "/ops");
  await page
    .getByLabel("Workspace code")
    .fill(readFileSync("work/phase9-access.txt", "utf8").trim());
  await page.getByRole("button", { name: "Open workspace" }).click();
  await page.locator(".kpi").first().waitFor();
  await page.locator("tbody a").first().waitFor();
  await snap("overview");
  await page.getByRole("link", { name: "Shipments", exact: true }).click();
  await page.getByLabel("Next page").click();
  await page.getByText(/11–20/).waitFor();
  await page.getByLabel("Search AWB").fill("none");
  await page.getByText(/No matching records/).waitFor();
  await page.getByRole("button", { name: "Reset" }).click();
  await page.getByLabel("States", { exact: true }).selectOption("VERIFIED");
  await page.locator("tbody .s-VERIFIED").first().waitFor();
  await snap("shipments");
  await page.locator("tbody a").first().click();
  await page.getByText("Simulator update verified").waitFor();
  await snap("timeline");
  for (const label of [
    "Exceptions",
    "Analytics",
    "Brands",
    "Settings",
    "Automation",
  ]) {
    await page.getByRole("link", { name: label, exact: true }).click();
    await page.locator("main h1").waitFor();
    await page.locator(".panel").first().waitFor();
    await snap(label.toLowerCase());
  }
  if (process.argv.includes("--archive")) {
    await page.getByText("View verified sandbox history").click();
    await page
      .locator("details, .notice button")
      .first()
      .waitFor({ timeout: 20000 });
    if (await page.locator(".notice button").count())
      await page.getByText("Retry", { exact: true }).click();
    await page.locator("details").first().waitFor({ timeout: 20000 });
    assert.equal(await page.locator("details").count(), 9);
    console.log("Atlas archive verified");
  }
  const fresh = await (
    await page.request.get(
      origin + "/api/ops/shipments?state=CONTACTED&restriction=Eligible",
    )
  ).json();
  assert(fresh.rows.length);
  await page.goto(origin + "/ops/inbox/" + fresh.rows[0].id);
  await page.getByText("Take over", { exact: true }).click();
  await page.getByText("Return to AI", { exact: true }).waitFor();
  await page
    .getByLabel("Message", { exact: true })
    .fill("How can I help with this test delivery?");
  await page.getByLabel("Send message").click();
  await page
    .locator(".bubble")
    .filter({ hasText: "this test delivery" })
    .last()
    .waitFor();
  await page.getByText("Return to AI", { exact: true }).click();
  await page.getByText("Take over", { exact: true }).waitFor();
  await snap("inbox");
  await customer(page, snap);
  for (const [width, height] of [
    [820, 1100],
    [390, 844],
    [360, 800],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(origin + "/ops");
    await page.locator(".kpi").first().waitFor();
    await snap("overview-" + width);
    await page.goto(origin + "/ops/shipments");
    await page.locator("tbody a").first().waitFor();
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await snap("queue-" + width);
    await page.getByLabel("Menu", { exact: true }).click();
    await page
      .getByRole("link", { name: "Conversations", exact: true })
      .click();
    await page.locator(".threadlist a").first().click();
    await page.locator(".threadtop").waitFor();
    await snap("thread-" + width);
  }
  assert.equal(errors.length, 0);
  console.log("Workspace browser checks passed");
} finally {
  await browser.close();
}
