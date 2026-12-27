import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--disable-background-networking"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1400, height: 970 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(30000);
  const click = async (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const nav = async (name) => page.locator("aside").getByText(name).click();
  await page.goto("http://127.0.0.1:5173/");
  await page.route(
    "**/api/demo",
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 800));
      await route.fulfill({ status: 503, json: { error: "unavailable" } });
    },
    { times: 1 },
  );
  await click("Open workspace");
  await page.getByText("Loading shipments…").waitFor();
  await page.getByText(/Offline · retrying/).waitFor();
  await page.locator(".recharts-area-curve").first().waitFor();
  await page.locator("select").first().selectOption({ index: 1 });
  await page.locator("select").first().selectOption({ index: 0 });
  await page.screenshot({ path: "work/phase5-dashboard.png" });
  await page.locator(".kpi").nth(2).click();
  await page.locator("td .s1").first().waitFor();
  await click("Next");
  await click("Previous");
  await page.locator(".search input").fill("xyz123");
  await page.getByText("No matching shipments").waitFor();
  await nav("Exceptions");
  await page.locator("td a").first().click();
  await page.getByText("Event timeline", { exact: false }).waitFor();
  await page.getByText("Open conversation").click();
  await click("Take over");
  await page.getByPlaceholder("Reply as agent").fill("How can we help?");
  await click("Send");
  await page.getByText("Customer view").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".bubbles").getByText("How can we help?").waitFor();
  await page.screenshot({ path: "work/phase5-chat.png" });
  await page.getByPlaceholder(/Message ·/).fill("STOP");
  await click("Send");
  await page.getByText(/messaging blocked/).waitFor();
  await page.getByLabel("Back to inbox").click();
  await page.getByText(/messaging blocked/).waitFor();
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  await click("Menu");
  await nav("Brand settings");
  await page.locator(".setting input").first().fill("Demo desk");
  await page.getByText("Save", { exact: true }).first().click();
  await page.getByText("Current · Demo desk").first().waitFor();
  await click("Menu");
  await click("Sign out");
  await page.getByText("Operations sign in").waitFor();
  assert.deepEqual(errors, []);
  console.log("Chrome desktop and mobile workflows passed");
} finally {
  await browser.close();
}
