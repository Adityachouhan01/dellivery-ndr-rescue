import type { Page } from "playwright";
export async function customer(page: Page, snap: (s: string) => Promise<void>) {
  await page.getByText("Customer view", { exact: true }).click();
  await page.locator(".portal .bubble").first().waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await snap("customer");
  if (process.argv.includes("--confirm")) {
    await page
      .getByLabel("Message", { exact: true })
      .fill("online pay karna hai");
    await page.getByLabel("Send message").click();
    await page.getByText("Confirm change").waitFor();
    await snap("confirmation");
    await page.getByText("Confirm change").click();
    await page.locator(".bubble .rich.result").waitFor();
    await page.locator(".portal > section > .result").waitFor();
    await snap("customer-result");
    await page.getByLabel("Back to inbox").click();
    await page.locator(".thread .s-VERIFIED").first().waitFor();
  }
}
