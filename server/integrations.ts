import { z } from "zod";
export const address = z.object({
  line1: z.string().trim().min(1),
  city: z.string().trim().min(1),
  landmark: z.string().trim().min(1),
  pincode: z.string().regex(/^[1-9]\d{5}$/),
});
export type Outcome =
  | { kind: "address"; details: z.infer<typeof address> }
  | {
      kind: "reattempt";
      date: string;
      slot: "morning" | "afternoon" | "evening";
    }
  | { kind: "prepaid" | "rto" | "opt-out" };
export type TenantTms = import("./tms.js").Reader;
export interface IntentAdapter {
  provider: "groq" | "demo";
  classify(input: {
    language: "en" | "hi" | "ta" | "hinglish";
    signals: ("date" | "address" | "payment" | "refusal")[];
  }): Promise<Outcome["kind"] | "review">;
}
export type EvalStart = { awb: string; tms_api_key: string };
export type EvalTurn = { text: string };
export type EvalReply = { messages: EvalTurn[] };
export type EvalStarted = EvalReply & { conversation_id: string };
