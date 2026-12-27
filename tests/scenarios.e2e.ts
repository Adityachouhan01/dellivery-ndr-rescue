import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
const base = "http://127.0.0.1:5199",
  dir = "work/reviewer-shots/";
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
try {
  const ctx = await browser.newContext({
    viewport: { width: 1360, height: 1000 },
  });
  ctx.setDefaultTimeout(9500);
  const p = await ctx.newPage(),
    op = await ctx.newPage(),
    other = await browser.newPage();
  const read = async (path = "chat") =>
    (await ctx.request.get(base + "/api/review/" + path)).json();
  const click = (text: string) =>
    p.getByText(text, { exact: true }).first().click();
  async function snap(name: string) {
    await p.waitForTimeout(250);
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await p.screenshot({ path: dir + name + ".png", fullPage: true });
    console.log("Passed", name);
  }
  await p.goto(base);
  await snap("landing");
  await p.locator(".startPick").click();
  await p.locator(".saved10").first().waitFor();
  await snap("scenarios");
  await other.goto(base + "/customer");
  await other.getByText("Demo tools").waitFor();
  const original = await read();
  const cases = [
    ["WAVE-01", "Reschedule", "Reschedule", "REATTEMPT_SCHEDULED"],
    ["PACK-02", "Correct an address", "Correct address", "ADDRESS_UPDATED"],
    ["CARE-03", "Switch to prepaid", "Pay online", "PAYMENT_LINK_SENT"],
  ];
  let saved = "";
  for (const [sku, scenario, action, event] of cases) {
    await p.locator(".products10 button").filter({ hasText: sku }).click();
    await click(scenario);
    await click("Start new conversation");
    await p.getByText("Demo tools").waitFor();
    const row = await read();
    assert.equal(row.order.product.sku, sku);
    assert.notEqual(original.session, row.session);
    await op.goto(base + "/review");
    await op.getByText("Take over", { exact: true }).waitFor();
    assert(op.url().endsWith(row.session));
    await p.locator(".options").getByText(action, { exact: true }).click();
    if (sku === "PACK-02") {
      for (const [name, value] of [
        ["House number and street", "12 Test Road"],
        ["Landmark", "School"],
        ["City", "Demo"],
        ["Pincode", "110001"],
      ])
        await p.getByLabel(name, { exact: true }).fill(value);
      await click("Check serviceability");
    } else await click("Review request");
    await click("Confirm change");
    await p.locator(".rich.result").waitFor();
    await op.getByText(/Simulator verified/).waitFor();
    await p.reload();
    await p.locator(".rich.result").waitFor();
    const done = await read();
    assert.equal(done.session, row.session);
    assert.equal(done.evidence, event);
    if (!saved) {
      saved = row.awb;
      assert(done.order.next.date);
    }
    const detail = await read("ops/conversations/" + row.session);
    assert.deepEqual(detail.order, done.order);
    assert.equal(detail.row.evidence, event);
    assert(
      (await read("ops/shipments/" + row.session + "/timeline")).events.some(
        (x: { kind: string }) => x.kind === "TMS_VERIFIED",
      ),
    );
    await snap(sku);
    await click("Test another product");
    await p.locator(".saved10").first().waitFor();
  }
  await p.getByLabel("Find test orders").fill(saved);
  assert.equal(await p.locator(".saved10").count(), 1);
  await p.locator(".saved10").click();
  await p.locator(".rich.result").waitFor();
  assert.equal((await read()).awb, saved);
  await p.setViewportSize({ width: 390, height: 844 });
  for (let i = 0; i < 2; i++) {
    const old = await read();
    await click("Demo tools");
    if (!i) {
      await snap("mobile-tools");
      const nextTab = ctx.waitForEvent("page");
      await p.getByText(/View completed shipment/).click();
      const detail = await nextTab;
      await detail.getByText("Event timeline", { exact: true }).waitFor();
      await detail.getByText("New slot", { exact: true }).waitFor();
      await detail.close();
    }
    await Promise.all([
      p.waitForEvent("framenavigated"),
      p.getByText(/Restart scenario with/).click(),
    ]);
    await p.getByText("Demo tools", { exact: true }).first().waitFor();
    const next = await read();
    assert.notEqual(old.awb, next.awb);
    assert.equal(next.reason, old.reason);
    assert.equal(next.state, "CONTACTED");
  }
  await click("My test orders");
  await p.locator(".saved10").first().waitFor();
  await snap("mobile-orders");
  assert.equal(await p.locator(".saved10").count(), 9);
  const isolated = await (
    await other.request.get(base + "/api/review/chat/demo/orders")
  ).json();
  assert.equal(isolated.orders.length, 4);
  assert(
    !isolated.orders.some(
      (x: { order: { awb: string } }) => x.order.awb === saved,
    ),
  );
  assert.equal((await read("ops/metrics")).verified, 3);
  console.log(
    "Two isolated browser sessions, three verified simulations and two fresh repeats passed",
  );
} finally {
  await browser.close();
}
