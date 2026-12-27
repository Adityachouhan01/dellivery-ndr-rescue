import type { Provider } from "../llm/provider.js";
import { interpret } from "../llm/provider.js";
import { mock } from "../llm/mock.js";
import { language } from "./language.js";
import { stop, yes, classify } from "./intents.js";
import { location, masked, normalize, unsafe } from "./privacy.js";
import { prepare, schedule, type Context } from "./rules.js";
import { replies, summary } from "./workflows.js";
import type { Memory } from "./state-machine.js";
import { bind } from "./confirmation.js";
export async function turn(
  m: Memory,
  text: string,
  c: Context,
  provider: Provider = mock,
  revision?: number,
): Promise<Memory> {
  const s = normalize(text);
  if (stop(s))
    return {
      ...m,
      state: "OPTED_OUT",
      intent: "opt_out",
      reply: "",
      draft: {},
      proposal: undefined,
      due: undefined,
    };
  if (!["CONTACTED", "REMINDED", "COLLECTING", "CONFIRMING"].includes(m.state))
    return { ...m, reply: "" };
  const l = language(s, m.language),
    r = replies(l);
  const next: Memory = {
    ...m,
    language: l,
    due: undefined,
    proposal: undefined,
    state: "COLLECTING",
    reply: r.help,
  };
  const review = (): Memory => ({
    ...next,
    state: "REVIEW",
    intent: "review",
    draft: {},
    reply: r.review,
  });
  if (!s || s.length > 800 || unsafe(s)) return review();
  const slots = { ...location(s), ...schedule(s, c.now) };
  if (
    m.intent === "address_update" &&
    /pin|पिन|பின்|\b\d{5,7}\b/.test(s) &&
    !slots.pincode
  )
    slots.pincode = "";
  const { signals, intent } = classify(s, slots, m.intent);
  const fail = (): Memory =>
    m.failures >= 1
      ? review()
      : { ...next, intent: "clarify", failures: m.failures + 1, draft: {} };
  if ((s.match(/\b\d{6}\b/g)?.length ?? 0) > 1) return fail();
  if (intent === "review") return review();
  if (intent === "no_promise" || intent === "close_politely")
    return {
      ...next,
      intent,
      reply: r[intent],
      draft: {},
      state: intent === "close_politely" ? "CLOSED" : "COLLECTING",
    };
  if (yes(s)) {
    if (!m.proposal || m.state !== "CONFIRMING") return fail();
    const validated = await prepare(m.intent, m.draft, c);
    if (!bind(m.proposal, revision ?? m.revision, c.now, validated))
      return fail();
    return {
      ...next,
      state: "PENDING",
      reply: r.pending,
      proposal: m.proposal,
    };
  }
  if (
    signals.includes("AMBIGUOUS") ||
    intent === "clarify" ||
    (signals.includes("NEGATION") &&
      intent !== "rto" &&
      !/cash|नकद|ghar pe|not home|house no\b/.test(s))
  )
    return fail();
  if (
    intent === "redirect" &&
    /^(?:hello|hey|hi|नमस्ते|வணக்கம்|english please|hindi please|tamil please|hinglish please)[!. ]*$/.test(
      s,
    )
  )
    return { ...next, intent: "clarify", reply: r.help, draft: {} };
  if (intent === "redirect")
    return m.failures ? review() : { ...next, intent, draft: {}, failures: 1 };
  const draft = { ...(m.intent === intent ? m.draft : {}), ...slots };
  if (intent === "address_update") {
    if (!draft.city && c.city && !m.draft.pincode) draft.city = c.city;
    if (
      m.draft.pincode &&
      slots.pincode &&
      slots.pincode !== m.draft.pincode &&
      !slots.city
    )
      delete draft.city;
  }
  const advice = await interpret(
    provider,
    masked(l, signals, draft, m.intent, !!m.proposal),
  );
  if (advice?.intent === "review" || advice?.intent === "opt_out")
    return review();
  if (!advice || advice.intent !== intent || advice.stance === "reject")
    return fail();
  const request = await prepare(intent, draft, c);
  if (!request) {
    if (intent === "prepaid") return review();
    return {
      ...next,
      intent,
      draft,
      reply: intent === "reattempt" ? r.schedule : r.address,
    };
  }
  const rev = m.revision + 1;
  return {
    ...next,
    intent,
    draft,
    revision: rev,
    state: "CONFIRMING",
    failures: 0,
    proposal: { revision: rev, expires: c.now + 900000, request },
    reply: summary(l, request),
  };
}
