import type { Models } from "../models.js";
import type { MutationPort, Shipment } from "../tms.js";
import type { Repository } from "../repository.js";
// Only the isolated local workspace registers this adapter. No network access.
export function simulator(
  m: Models,
  tenant: string,
  codec: Repository["codec"],
): MutationPort {
  async function read(awb: string): Promise<Shipment> {
    const cached = await m.receipts.findOne({
      tenant,
      kind: "local-readback",
      sourceId: awb,
    });
    if (cached)
      return JSON.parse(codec.read(String(cached.get("resultRef")), awb));
    const s = await m.shipments.findOne({ tenant, awb }).orFail();
    return {
      awb,
      status: String(s.get("status")),
      payment_mode: String(s.get("paymentMode")),
      opted_out: false,
      timeline: [],
    };
  }
  return {
    read,
    pin: async (pin) => ["110001", "560001", "600001", "400001"].includes(pin),
    async send(awb, w, key, gate) {
      const row = await read(awb);
      await gate();
      const prior = await m.receipts.exists({
        tenant,
        kind: "local-readback",
        sourceId: awb,
        requestDigest: key,
      });
      if (prior) return 200;
      if (w.kind === "reattempt") {
        row.status = "REATTEMPT_SCHEDULED";
        row.next_attempt = w.body;
      }
      if (w.kind === "rto") row.status = "RTO_CONFIRMED";
      if (w.kind === "address") row.address = w.body;
      if (w.kind === "prepaid") row.payment_mode = "PREPAID_PENDING";
      if (w.kind === "opt-out") row.opted_out = true;
      row.timeline.push({
        at: new Date().toISOString(),
        event: {
          reattempt: "REATTEMPT_SCHEDULED",
          rto: "RTO_CONFIRMED",
          address: "ADDRESS_UPDATED",
          prepaid: "PAYMENT_LINK_SENT",
          "opt-out": "CUSTOMER_OPTED_OUT",
        }[w.kind],
      });
      await m.receipts.updateOne(
        { tenant, kind: "local-readback", sourceId: awb },
        {
          $set: {
            requestDigest: key,
            resultRef: codec.seal(JSON.stringify(row), awb),
            outcome: "simulated",
          },
        },
        { upsert: true },
      );
      return 200;
    },
  };
}
