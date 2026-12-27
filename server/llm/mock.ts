import type { Provider } from "./provider.js";
import type { Intent } from "./schema.js";
const map: Record<string, Intent> = {
  ASK_DATE: "reattempt",
  HAS_SLOT: "reattempt",
  LOCATION: "address_update",
  PAY_LINK: "prepaid",
  REFUSAL: "rto",
  ABUSE: "close_politely",
  REFUND: "no_promise",
  UNRELATED: "redirect",
  HELP: "review",
};
export const mock: Provider = {
  async classify({ signals: s, language, prior }) {
    return {
      language,
      intent: s.map((x) => map[x]).find(Boolean) ?? prior,
      stance: s.includes("EDIT")
        ? "edit"
        : s.includes("AFFIRM")
          ? "affirm"
          : s.includes("NEGATION") &&
              !s.some((x) =>
                ["PAY_LINK", "REFUSAL", "ASK_DATE", "LOCATION"].includes(x),
              )
            ? "reject"
            : "unclear",
      missing: [],
      confidence: 1,
    };
  },
};
