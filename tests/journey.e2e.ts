import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
const origin = "http://127.0.0.1:5199";
const dir = "work/phase10a-shots/";
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 930 },
});
ctx.setDefaultTimeout(10000);
const page = await ctx.newPage();
const problems: string[] = [];
ctx.on("page", (p) => p.on("pageerror", (e) => problems.push(e.name)));
let stage = "landing";
const shot = async (p: typeof page, name: string) => {
  await p.waitForTimeout(430);
  assert(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  await p.screenshot({ path: dir + name + ".png" });
  console.log("OK", name);
};
try {
  await page.goto(origin);
  await page.getByText("Get delivery help").waitFor();
  await shot(page, "landing");
  stage = "standalone";
  await page.getByText("Get delivery help").click();
  await page.getByLabel("Message", { exact: true }).waitFor();
  assert.equal(await page.locator("aside").count(), 0);
  await shot(page, "customer");
  await page.getByText("Show my order", { exact: true }).click();
  await page.locator(".bubble .product").waitFor();
  await page.reload();
  await page.locator(".bubble .product").waitFor();
  await shot(page, "order");
  stage = "reviewer";
  const op = await ctx.newPage();
  await op.goto(origin);
  await op.getByText("Explore the reviewer demo").click();
  await op.getByText("Take over", { exact: true }).click();
  await op.getByText("Return to AI", { exact: true }).waitFor();
  await op
    .getByLabel("Message", { exact: true })
    .fill("I can help with your next delivery.");
  await op.getByLabel("Send message").click();
  await page.getByText("I can help with your next delivery.").waitFor();
  await op.getByLabel("Private note").fill("Operator only fixture");
  await op.getByText("Save private note").click();
  await op.getByText("Operator only fixture").waitFor();
  await shot(op, "operator");
  await page.reload();
  await page.getByText("I can help with your next delivery.").waitFor();
  assert.equal(await page.getByText("Operator only fixture").count(), 0);
  stage = "operator invite";
  await op.locator(".operate").getByText("Reschedule", { exact: true }).click();
  await page
    .locator(".bubble .smallcta")
    .last()
    .getByText("Reschedule", { exact: true })
    .or(page.locator(".rich.request button"))
    .first()
    .click();
  await shot(page, "schedule");
  await page.getByText("Review request").click();
  await page.getByText("Decline change").click();
  await page.getByText(/Change declined/).waitFor();
  stage = "payment";
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".tools10").getByText("Pay online").click();
  await page.getByText("Review request").click();
  await page.getByText("Confirm change").waitFor();
  await shot(page, "mobile-confirm");
  await page.getByText("Confirm change").click();
  await page.getByText("Try payment simulation").click();
  await page.getByText("Simulate checkout").click();
  await page.getByText(/Simulation finished/).waitFor();
  await shot(page, "simulation");
  await page.reload();
  await page.getByText("Try payment simulation").waitFor();
  await shot(page, "pending");
  await op.getByText(/Simulator verified/).waitFor();
  await op.reload();
  await op.getByText(/Simulator verified/).waitFor();
  await shot(op, "synced");
  stage = "tablet";
  await op.setViewportSize({ width: 820, height: 1050 });
  await op
    .getByRole("link", { name: "Shipments", exact: true })
    .first()
    .click({ timeout: 1500 })
    .catch(async () => {
      await op.getByLabel("Menu", { exact: true }).click();
      await op.getByRole("link", { name: "Shipments", exact: true }).click();
    });
  await op.locator("tbody a").first().waitFor();
  assert(op.url().includes("/review/ops/"));
  await shot(op, "tablet");
  stage = "opt out";
  await page.getByText("Stop messages").click();
  await page.getByText("Messages stopped.", { exact: true }).waitFor();
  await page.reload();
  await page.getByText("Messages stopped.", { exact: true }).waitFor();
  await shot(page, "stop");
  for (const kind of ["Return order", "Reschedule", "Correct address"]) {
    stage = kind;
    await page.goto(origin + "/customer?fresh=1");
    await page.locator(".tools10").getByText(kind, { exact: true }).click();
    if (kind === "Correct address") {
      for (const [name, value] of [
        ["House number and street", "12 Sample Road"],
        ["Landmark", "School"],
        ["City", "Demo"],
        ["Pincode", "110001"],
      ]) {
        await page.getByLabel(name, { exact: true }).fill(value);
      }
      await page.getByText("Check serviceability", { exact: true }).click();
    } else if (kind === "Return order") {
      await page.getByText("Review return", { exact: true }).click();
    } else {
      await page.getByLabel("Time slot").selectOption("evening");
      await page.getByText("Review request", { exact: true }).click();
    }
    const confirm = page.getByText(
      kind === "Return order" ? "Confirm return to sender" : "Confirm change",
      { exact: true },
    );
    await confirm.waitFor();
    if (kind === "Return order") await shot(page, "return-confirm");
    await confirm.click();
    await page.locator(".bubble .rich.result").waitFor();
    await page.reload();
    await page.locator(".bubble .rich.result").waitFor();
    await shot(page, kind.toLowerCase().replace(" ", "-") + "-result");
  }
  assert.deepEqual(problems, []);
  console.log("Isolated review journey passed");
} catch (e) {
  console.error(
    "Journey stopped",
    stage,
    (e as Error).name,
    (e as Error).message.split("\n")[0].slice(0, 105),
  );
  await page.screenshot({ path: dir + "check.png" });
  process.exitCode = 1;
} finally {
  await browser.close();
}
