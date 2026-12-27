import type { Intent, Language } from "../llm/schema.js";
import type { Proposal } from "./confirmation.js";
import type { Slots } from "./privacy.js";
import { replies, opening } from "./workflows.js";
export type State =
  | "CONTACTED"
  | "REMINDED"
  | "COLLECTING"
  | "CONFIRMING"
  | "PENDING"
  | "UNCERTAIN"
  | "VERIFIED"
  | "REVIEW"
  | "OPTED_OUT"
  | "CLOSED";
export interface Memory {
  state: State;
  language: Language;
  intent: Intent;
  revision: number;
  draft: Slots;
  proposal?: Proposal;
  failures: number;
  due?: number;
  reply: string;
}
export const grace = 1800000;
export function start(language: Language, reason: string, now: number): Memory {
  return {
    state: "CONTACTED",
    language,
    intent: "clarify",
    revision: 0,
    draft: {},
    failures: 0,
    due: now + grace,
    reply: opening(language, reason),
  };
}
export function timer(m: Memory, now: number): Memory {
  if (!m.due || now < m.due) return { ...m, reply: "" };
  if (m.state === "CONTACTED")
    return {
      ...m,
      state: "REMINDED",
      intent: "no_reply",
      due: now + grace,
      reply: replies(m.language).remind,
    };
  if (m.state === "REMINDED")
    return {
      ...m,
      state: "REVIEW",
      intent: "no_reply",
      due: undefined,
      reply: "",
    };
  return { ...m, reply: "" };
}
