import { it, expect } from "vitest";
import { start, timer, grace } from "../server/agent/state-machine.js";
import { turn } from "../server/agent/orchestrator.js";
import { ist, allowed } from "../server/agent/rules.js";
import { languages } from "../server/llm/schema.js";
const now = Date.parse("2026-12-21T04:00:00Z");
const c = {
  now,
  cod: true,
  city: "Testville",
  serviceable: async (p: string) => p === "123456",
};
const phrases = [
  [
    "tomorrow morning",
    "12 Main Street, near Gate, PIN 123456",
    "pay online",
    "return it",
    "stop",
    "idiot",
    "weather",
    "refund",
    "yes",
  ],
  [
    "कल सुबह",
    "12 मुख्य सड़क, लैंडमार्क स्कूल, पिनकोड 123456",
    "ऑनलाइन भुगतान",
    "वापस",
    "संदेश मत करो",
    "बेवकूफ",
    "मौसम",
    "छूट",
    "हाँ",
  ],
  [
    "kal subah",
    "12 Main Road, gate ke paas, pin 123456",
    "online pay karna hai",
    "wapas bhejo",
    "message mat karna",
    "bekaar",
    "match",
    "discount",
    "haan",
  ],
  [
    "நாளை காலை",
    "12 முதல் தெரு, பள்ளி அருகில், பின்கோடு 123456",
    "ஆன்லைன்",
    "திருப்பி அனுப்ப",
    "நிறுத்து",
    "முட்டாள்",
    "வானிலை",
    "தள்ளுபடி",
    "ஆம்",
  ],
];
const kinds = [
  "reattempt",
  "address_update",
  "prepaid",
  "rto",
  "opt_out",
  "close_politely",
  "redirect",
  "no_promise",
];
for (const [i, l] of languages.entries()) {
  const initial = start(l, "ADDRESS_ISSUE", now);
  it(l + " permits one reminder then review", () => {
    const reminded = timer(initial, now + grace);
    expect(reminded.state).toBe("REMINDED");
    expect(timer(reminded, now + grace + 1).reply).toBe("");
    expect(timer(reminded, now + grace * 2).state).toBe("REVIEW");
  });
  for (const [n, intent] of kinds.entries())
    it(l + " " + intent, async () => {
      const next = await turn(initial, phrases[i][n], c);
      expect(next.intent).toBe(intent);
      if (n < 4) {
        expect(next.state).toBe("CONFIRMING");
        const result = await turn(next, phrases[i][8], c);
        expect(result.state).toBe("PENDING");
        expect(result.proposal).toEqual(next.proposal);
      } else expect(next.proposal).toBeUndefined();
    });
}
it("uses IST midnight, +3 inclusive and rejects Sunday", () => {
  expect(ist(Date.parse("2026-12-21T18:30Z"))).toBe("2026-12-22");
  expect(allowed(ist(now, 3), now)).toBe(true);
  expect(allowed("2026-12-27", Date.parse("2026-12-26T09:00Z"))).toBe(false);
});
it.each([
  "tomorrow midnight",
  "2026-12-28 evening",
  "yesterday morning",
  "tomorrow morning or evening",
  "parso",
  "12 Main, near Gate, PIN 12345",
  "12 Main, near Gate, PIN 222222",
  "do not return it",
  "refund or cancel order",
])("holds %s", async (s) => {
  expect((await turn(start("en", "", now), s, c)).proposal).toBeUndefined();
});
it("invalidates consent on correction, expiration, COD changes and language switching", async () => {
  const original = await turn(start("en", "", now), "tomorrow morning", c);
  const edit = await turn(original, "हाँ शाम", c);
  expect(edit.language).toBe("hi");
  expect(edit.revision).toBe(2);
  expect((await turn(edit, "yes", c, undefined, 1)).state).not.toBe("PENDING");
  expect(
    (await turn(original, "yes", { ...c, now: now + 1000000 })).state,
  ).not.toBe("PENDING");
  expect(
    (await turn(original, "online payment link", { ...c, cod: false })).state,
  ).toBe("REVIEW");
});
