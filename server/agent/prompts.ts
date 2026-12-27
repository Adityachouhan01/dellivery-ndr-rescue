import { z } from "zod";
import { languages, fields, intents } from "../llm/schema.js";
export const prompt = z.strictObject({
  language: z.enum(languages),
  signals: z
    .array(
      z.enum([
        "ASK_DATE",
        "HAS_SLOT",
        "LOCATION",
        "PAY_LINK",
        "REFUSAL",
        "ABUSE",
        "REFUND",
        "UNRELATED",
        "AFFIRM",
        "NEGATION",
        "EDIT",
        "AMBIGUOUS",
        "HELP",
      ]),
    )
    .max(13),
  present: z.array(z.enum(fields)).max(6),
  prior: z.enum(intents),
  proposal: z.boolean(),
});
export type Prompt = z.infer<typeof prompt>;
export const instruction =
  "Classify a delivery turn using only signals. Return JSON. Use input language. ASK_DATE or HAS_SLOT means reattempt, LOCATION address_update, PAY_LINK prepaid, REFUSAL rto, ABUSE close_politely, REFUND no_promise, UNRELATED redirect, HELP review. EDIT overrides AFFIRM. Mark missing fields. Never infer consent or issue actions. Use clarify if ambiguous. Confidence must be between 0 and 1.";
