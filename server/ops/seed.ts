import { randomUUID } from "node:crypto";
import { repository } from "../repository.js";
import type { Models } from "../models.js";
import { conversations } from "./conversations.js";
import { simulator } from "./simulator.js";
import { allowed, ist } from "../agent/rules.js";
export const catalog = [
  {
    brand: "boAt",
    name: "Wave wireless headphones",
    sku: "WAVE-01",
    amount: 1499,
  },
  { brand: "Myntra", name: "Everyday backpack", sku: "PACK-02", amount: 899 },
  { brand: "Nykaa", name: "Herbal care kit", sku: "CARE-03", amount: 549 },
  { brand: "Noise", name: "Active fitness band", sku: "BAND-04", amount: 1999 },
];
export const reasons = [
  "FUTURE_DELIVERY_REQUESTED",
  "CUSTOMER_NOT_REACHABLE",
  "ADDRESS_ISSUE",
  "COD_NOT_READY",
  "CUSTOMER_REFUSED",
] as const;
export async function enroll(
  m: Models,
  tenant: string,
  key: Buffer,
  total = 36,
  scenario?: {
    sku: string;
    reason: (typeof reasons)[number];
    language: "en" | "hi" | "hinglish" | "ta";
  },
) {
  const repo = repository(m.jobs.db, m, tenant, key);
  const chat = conversations(m, tenant, key, simulator(m, tenant, repo.codec));
  const labels = catalog.map((p) => p.brand);
  const demo = tenant.startsWith("fixture-demo-");
  const index = scenario ? catalog.findIndex((p) => p.sku === scenario.sku) : 0;
  if (scenario && (!demo || index < 0)) throw Error("Invalid scenario");
  const productIndex = (i: number) =>
    scenario ? index : [0, 1, 2, 3, 0][i % 5];
  const languages = ["en", "hi", "hinglish", "ta"] as const;
  await m.principals.updateOne(
    { tenant, subject: "local-manager" },
    { $setOnInsert: { role: "manager", enabled: true } },
    { upsert: true },
  );
  for (const label of labels)
    await m.brands.updateOne(
      { tenant, brandId: label },
      {
        $setOnInsert: {
          label,
          supportName: "Dellivery Support",
          tone: "friendly",
          actions: ["reattempt", "address", "prepaid", "rto"],
          languages: [...languages],
          version: 0,
        },
      },
      { upsert: true },
    );

  async function product(i: number, awb: string) {
    const { name, sku, amount } = catalog[productIndex(i)];
    await m.shipments.updateOne(
      { tenant, awb, product: { $exists: false } },
      {
        $set: {
          product: repo.codec.seal(
            JSON.stringify({
              name,
              sku,
              quantity: 1,
              amount,
              orderId:
                "DEMO-" + (demo ? awb.slice(10).toUpperCase() : 7301 + i),
            }),
            awb + ":product",
          ),
        },
      },
    );
  }
  if (
    !scenario &&
    (await m.receipts.exists({ tenant, kind: "workspace", sourceId: "ready" }))
  ) {
    for (let i = 0; i < total; i++)
      await product(i, "fixture-dl" + (84972631 - i * 31));
    return;
  }
  const date = [1, 2, 3]
    .map((n) => ist(Date.now(), n))
    .find((d) => allowed(d, Date.now()));
  for (let i = 0; i < total; i++) {
    const ndrId = scenario ? "fixture-" + randomUUID() : "fixture-local-" + i,
      awb =
        "fixture-dl" +
        (demo
          ? randomUUID().replaceAll("-", "").slice(0, 14)
          : 84972631 - i * 31);
    if (await m.conversations.exists({ tenant, ndrId })) continue;
    const id = await repo.create({
      ndrId,
      awb,
      contact: scenario ? "fixture-" + randomUUID() : "fixture-contact-" + i,
    });
    await product(i, awb);
    const reason = scenario?.reason ?? reasons[i % 5];
    const language =
      scenario?.language ?? languages[[0, 1, 0, 2, 3, 0, 2][i % 7]];
    await m.shipments.updateOne(
      { tenant, awb },
      { $set: { brandId: labels[productIndex(i)] } },
    );
    await m.conversations.updateOne(
      { tenant, ndrId },
      {
        $set: {
          reason,
          language,
          attemptNo: (i % 3) + 1,
          attemptedAt: new Date(Date.now() - i * 2700000),
        },
      },
    );
    if (i % 12 === 7) {
      await m.identities.updateOne(
        {
          tenant,
          identity: (
            await m.conversations.findOne({ tenant, ndrId }).orFail()
          ).get("identity"),
        },
        { $set: { syncState: "hold" } },
      );
      await m.jobs.updateOne(
        { tenant, targetId: id },
        { $set: { state: "CANCELED" } },
      );
      continue;
    }
    await repo.agent({
      kind: "open",
      ndrId,
      language,
      reason,
      clientId: randomUUID(),
      version: 0,
      now: Date.now(),
    });
    async function send(text: string, version = 1, revision = 0) {
      await chat.receive(id, {
        text,
        clientId: randomUUID(),
        version,
        revision,
      });
    }
    if (scenario) return id;
    if (demo) continue;
    const n = i % 12;
    if (n === 1 || n === 9) await send("human agent please");
    if (n === 2)
      await send(
        "change address to 12 test road, near school, city test, PIN 000000",
      );
    if (n === 4 || n === 6 || n === 10 || n === 11) {
      await send(n === 4 ? "online pay karna hai" : date + " morning");
      if (n !== 6) await send("yes", 2, 1);
    }
    if (n === 8) await send("STOP");
  }
  await new m.receipts({
    tenant,
    kind: "workspace",
    sourceId: "ready",
    outcome: "enrolled",
  }).save();
}
