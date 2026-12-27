import { z } from "zod";
import { normalize, unsafe } from "./privacy.js";
import type { Memory } from "./state-machine.js";
import type { Models } from "../models.js";
import type { Repository } from "../repository.js";
import type { Case } from "../ops/shipments.js";

export const product = z.strictObject({
  name: z.string().min(1).max(100),
  sku: z.string().max(40),
  quantity: z.int().positive(),
  amount: z.number().nonnegative(),
  orderId: z.string().max(40).optional(),
  more: z
    .array(
      z.strictObject({
        name: z.string().min(1).max(100),
        sku: z.string().max(40),
        quantity: z.int().positive(),
      }),
    )
    .max(29)
    .optional(),
});
const order = z.strictObject({
  brand: z.string(),
  awb: z.string(),
  payment: z.string(),
  status: z.string(),
  product: product.optional(),
  next: z
    .strictObject({
      date: z.iso.date(),
      slot: z.enum(["morning", "afternoon", "evening"]),
    })
    .optional(),
});
export type Order = z.infer<typeof order>;
const kinds = z.enum(["reattempt", "address", "prepaid", "rto"]);
export const card = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("order"), order }),
  z.strictObject({ type: z.literal("request"), kind: kinds }),
  z.strictObject({
    type: z.literal("confirm"),
    kind: kinds,
    revision: z.int().positive(),
  }),
  z.strictObject({ type: z.literal("quick") }),
  z.strictObject({ type: z.literal("result"), kind: kinds }),
  z.strictObject({ type: z.literal("event") }),
]);
export type Card = z.infer<typeof card>;
export async function orderFor(
  m: Models,
  tenant: string,
  codec: Repository["codec"],
  r: Case,
): Promise<Order> {
  const c = await m.conversations
    .findOne({ tenant, conversationId: r.id })
    .orFail();
  const awb = String(c.get("awb"));
  const s = await m.shipments
    .findOne({ tenant, awb, identity: c.get("identity") })
    .orFail();
  return order.parse({
    brand: r.brand,
    awb: r.awb,
    payment: s.get("paymentMode"),
    status: s.get("status"),
    product: s.get("product")
      ? JSON.parse(codec.read(String(s.get("product")), awb + ":product"))
      : undefined,
    next: s.get("nextAttempt")
      ? JSON.parse(String(s.get("nextAttempt")))
      : undefined,
  });
}
export function orderReply(text: string, o: Order) {
  const s = normalize(text);
  if (
    /\b(?:human|agent|operator|confused|not mine|wrong order|not my order|whose order|don't recognize|did not place|didn't place|did not order)\b|नहीं किया|செய்யவில்லை/.test(
      s,
    )
  )
    return;
  if (
    !/\b(?:order|sku|product|track|shipment|delivery status|amount|how much|item details|payment status)\b|ऑर्डर|பொருள்/.test(
      s,
    ) ||
    /\b(cancel|refuse|return|rto|reschedule|address|change|prepaid|discount|refund|pay online|payment link|back|do not want)\b|didn.t order|never ordered|not order/.test(
      s,
    )
  )
    return;
  const p = o.product;
  const refs = s.match(/\b(?:[a-z]+-?\d[\w-]*|\d{3,}|[\w]+-[\w-]+)\b/g) ?? [];
  const invalid = refs.some(
    (x) =>
      ![p?.sku, p?.orderId, o.awb, ...(p?.more ?? []).map((x) => x.sku)].some(
        (v) => v?.toLowerCase() === x,
      ),
  );
  if (
    unsafe(s) ||
    invalid ||
    /\b(other|another|someone)\b/.test(s) ||
    (/\b(?:sku|order id|awb)\s*[:#]?\s+[a-z]+\b/.test(s) &&
      !refs.length &&
      !s.includes(p?.sku.toLowerCase() ?? " "))
  )
    return {
      text: "I can only look up the shipment linked to this conversation.",
    };
  return {
    text: [
      o.brand + " · " + o.awb,
      p
        ? p.name +
          " × " +
          p.quantity +
          " · SKU " +
          p.sku +
          (p.orderId ? " · " + p.orderId : "") +
          (p.more ?? [])
            .map((x) => " · " + x.name + " × " + x.quantity + " · SKU " + x.sku)
            .join("")
        : "Product details unavailable",
      o.status,
      o.payment + (p ? " · ₹" + p.amount : ""),
      o.next ? o.next.date + " " + o.next.slot + " IST" : "",
    ]
      .filter(Boolean)
      .join(" · "),
    card: card.parse({ type: "order", order: o }),
  };
}
export function assistantCard(next: Memory): Card | undefined {
  if (next.state === "CONFIRMING" && next.proposal)
    return card.parse({
      type: "confirm",
      kind: next.proposal.request.kind,
      revision: next.revision,
    });
  if (next.state === "CONTACTED") return { type: "quick" };
  if (["PENDING", "REVIEW"].includes(next.state)) return { type: "event" };
  if (
    next.state === "COLLECTING" &&
    ["reattempt", "address_update"].includes(next.intent)
  )
    return {
      type: "request",
      kind: next.intent === "reattempt" ? "reattempt" : "address",
    };
}
export const invitations = {
  reattempt: "Please choose a new delivery day and time.",
  address: "Please check and correct your delivery address.",
  prepaid: "Would you like to request online payment instead of cash?",
  rto: "Would you like to return this shipment to the sender?",
};
export const quick = {
  en: "I’m checking your delivery. How can I help?",
  hi: "मैं आपकी डिलीवरी देख रहा हूँ। कैसे मदद करूँ?",
  hinglish: "Main aapki delivery check kar raha hoon. Kaise help karun?",
  ta: "உங்கள் டெலிவரியைச் சரிபார்க்கிறேன். எப்படி உதவலாம்?",
};
export const requestChoice = z.enum([
  "order",
  "note",
  "en",
  "hi",
  "hinglish",
  "ta",
  "reattempt",
  "address",
  "prepaid",
  "rto",
]);
export type Choice = z.infer<typeof requestChoice>;
export function paymentUrl(value: unknown, approved: readonly string[] = []) {
  if (typeof value !== "string" || value.length > 1024) return;
  try {
    const u = new URL(value);
    if (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      !u.hash &&
      approved.includes(u.origin)
    )
      return u.href;
  } catch {
    return;
  }
}
