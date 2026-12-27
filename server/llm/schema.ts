import { z } from "zod";
export const languages = ["en", "hi", "hinglish", "ta"] as const;
export type Language = (typeof languages)[number];
export const intents = [
  "reattempt",
  "address_update",
  "prepaid",
  "rto",
  "opt_out",
  "no_reply",
  "close_politely",
  "redirect",
  "no_promise",
  "clarify",
  "review",
] as const;
export const fields = [
  "date",
  "slot",
  "line1",
  "landmark",
  "city",
  "pincode",
] as const;
export const decision = z.strictObject({
  intent: z.enum(intents),
  language: z.enum([...languages, "unknown"]),
  stance: z.enum(["affirm", "reject", "edit", "unclear"]),
  missing: z
    .array(z.enum(fields))
    .max(6)
    .refine((a) => new Set(a).size === a.length),
  confidence: z.number().min(0).max(1),
});
export type Decision = z.infer<typeof decision>;
export type Intent = Decision["intent"];
export const wire = {
  type: "object",
  additionalProperties: false,
  required: ["intent", "language", "stance", "missing", "confidence"],
  properties: {
    intent: { type: "string", enum: intents },
    language: { type: "string", enum: [...languages, "unknown"] },
    stance: { type: "string", enum: ["affirm", "reject", "edit", "unclear"] },
    missing: { type: "array", items: { type: "string", enum: fields } },
    confidence: { type: "number" },
  },
};
