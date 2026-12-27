import type { Slots } from "./privacy.js";
import type { Write } from "../ledger.js";
export type Context = {
  now: number;
  cod: boolean;
  city?: string;
  serviceable: (pin: string) => Promise<boolean>;
};
export function ist(now: number, days = 0) {
  return new Date(now + 19800000 + days * 86400000).toISOString().slice(0, 10);
}
export function allowed(date: string, now: number) {
  return (
    [0, 1, 2, 3].some((n) => ist(now, n) === date) &&
    new Date(date + "T00:00:00Z").getUTCDay() !== 0
  );
}
export function schedule(s: string, now: number): Slots {
  const result: Slots = {};
  const absolute = s.match(/\b\d{4}-\d{2}-\d{2}\b/g);
  const terms = [
    /today|\baaj\b|आज|இன்று/,
    /tomorrow|tommorow|tomorow|tmrw|\bkal\b|कल|நாளை/,
    /day after tomorrow|परसों|நாளை மறுநாள்|மறுநாள்/,
  ];
  const day = terms.map((r, i) => (r.test(s) ? i : -1)).filter((i) => i !== -1);
  const offsets = s.match(
    /(?:in |after )?(\d+) days?|(\d+) दिन बाद|(\d+) din baad|(\d+) நாட்/,
  );
  if (
    (offsets && (day.length || absolute)) ||
    (absolute && /\bparso[n]?\b/.test(s))
  )
    result.date = "";
  else if (absolute)
    result.date = absolute.length === 1 && !day.length ? absolute[0] : "";
  else if (offsets)
    result.date = ist(
      now,
      Math.min(10, Number(offsets.slice(1).find(Boolean))),
    );
  else if (/\bparso[n]?\b/.test(s))
    result.date =
      /\b(deliver|aana|aao|aa jao|bhej|karna|karo|chahiye|theek|ho)\b/.test(s)
        ? ist(now, 2)
        : "";
  else if (day.length)
    result.date =
      day.length === 1
        ? ist(now, day[0])
        : day.length === 2 && day.includes(2) && day.includes(1)
          ? ist(now, 2)
          : "";
  const choices = [
    /morning|mornin\b|mrng\b|subah|सुबह|காலை/,
    /afternoon|dop[ae]?har|दोपहर|மதியம்|பிற்பகல்/,
    /evening|evng\b|sha+ m|shaam|sham|शाम|மாலை/,
  ];
  const hits = choices
    .map((r, i) => (r.test(s) ? ["morning", "afternoon", "evening"][i] : ""))
    .filter(Boolean);
  if (hits.length || /night|midnight|रात|இரவு/.test(s))
    result.slot = hits.length === 1 && !/night|रात|இரவு/.test(s) ? hits[0] : "";
  return result;
}
export async function prepare(
  intent: string,
  x: Slots,
  c: Context,
): Promise<Write | undefined> {
  if (
    intent === "reattempt" &&
    x.date &&
    allowed(x.date, c.now) &&
    (x.slot === "morning" || x.slot === "afternoon" || x.slot === "evening")
  )
    return {
      kind: "reattempt",
      body: { date: x.date, slot: x.slot, note: "" },
    };
  if (intent === "address_update") {
    const { line1, landmark, pincode, city } = x;
    if (
      line1 &&
      /\d/.test(line1) &&
      line1.length >= 4 &&
      city &&
      landmark &&
      pincode &&
      /^[1-9]\d{5}$/.test(pincode) &&
      (await c.serviceable(pincode).catch(() => false))
    )
      return { kind: "address", body: { line1, landmark, pincode, city } };
  }
  if (intent === "prepaid" && c.cod)
    return { kind: "prepaid", body: { mode: "prepaid" } };
  if (intent === "rto")
    return { kind: "rto", body: { reason: "Confirmed refusal" } };
}
