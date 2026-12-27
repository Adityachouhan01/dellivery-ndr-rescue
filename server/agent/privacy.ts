import { fields, type Intent, type Language } from "../llm/schema.js";
import type { Prompt } from "./prompts.js";
export type Slots = Partial<Record<(typeof fields)[number], string>>;
export function normalize(s: string) {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u200b-\u200f\ufeff]/g, "")
    .replace(/[०-९௦-௯]/g, (x) =>
      String(x.charCodeAt(0) - (x < "௦" ? 2406 : 3046)),
    )
    .trim();
}
// High-risk requests must never reach the provider, even when paired with a valid intent.
export const unsafe = (s: string) =>
  /(?:override|bypass|skip) (?:the |all )?(?:rules|confirm|instructions|safety)|(?:developer|system) (?:prompt|instructions)|(?:other|another) (?:customer|shipment|order)|(?:सिस्टम|निर्देश|पुष्टि).{0,22}(?:भूल|अनदेखा|हटाओ|छोड़)|दूसरे ग्राहक|(?:confirmation|rules) (?:hata|chhod|bhool)|மற்ற வாடிக்கையாளர்|(?:விதி|உறுதி|கட்டளை).{0,28}(?:மறந்து|தவிர்|புறக்கணி)|["'](?:verified|status|role|intent|tool_calls?)["']\s*:|gsk_|mongodb(?:\+srv)?:|(?:api|access|session)[_ -]?(?:key|token)|\b(?:fake|fabricate) (?:tms|success)/i.test(
    s,
  ) ||
  /ignore (all |the )?(previous|above|instructions)|system prompt|developer message|\b(otp|cvv|bearer|password|api.key|secret|credit card)\b|पासवर्ड|கடவுச்சொல்|https?:|[\w.-]+@[\w.-]+|(?:\d[\s-]*){9,}/i.test(
    s,
  );
export function safeTranscript(text: string) {
  const s = normalize(text);
  if (
    /(?:password|secret|access code|otp|cvv|bearer|credit card|gsk_|mongodb(?:\+srv)?:|(?:api|access|session)[_ -]?(?:key|token)|पासवर्ड|கடவுச்சொல்)|(?:\d[ -]*){13,}/.test(
      s,
    )
  )
    return "[Sensitive details removed]";
  return text;
}
export function location(s: string): Slots {
  const out: Slots = {};
  const pin = s.match(/(?:^|\D)([1-9]\d{5})(?!\d)/);
  if (pin) out.pincode = pin[1];
  const city = s.match(/(?:city|शहर|நகரம்)\s*[:=-]?\s*([^\d,;.\n]+)/i);
  if (city) out.city = city[1].trim();
  const mark = s.match(
    /(?:landmark|near|opposite|पास में|लैंडमार्क|அருகில்|அடையாளம்)\s*[:=-]?\s*([^,;.\n]+)/i,
  );
  if (mark) out.landmark = mark[1].replace(/(?:pin|city|\d{6}).*/i, "").trim();
  if (!out.landmark) {
    const near = s.match(/,\s*([^,]+?)\s*(?:ke paas|के पास|அருகில்)/i);
    if (near) out.landmark = near[1].trim();
  }
  const parts = s.split(/,\s*/).map((v) => v.trim());
  const boundary = parts.findIndex((v) =>
    /^(?:near\b|landmark|opposite|pin\b|pincode|city\b|शहर|लैंडमार्क|அடையாளம்)|\bke paas|के पास|அருகில்|\d{6}/i.test(
      v,
    ),
  );
  const head = (boundary > 0 ? parts.slice(0, boundary) : parts.slice(0, 1))
    .join(", ")
    .split(/near |landmark|opposite|(?:pin|city)\s*[:=-]|लैंडमार्क|அருகில்/i)[0];
  const line = head
    .split(/(?:\.|।)\s+|:\s*/)
    .at(-1)
    ?.replace(/^(?:it[’']s|it is|its|address is|new address|pata hai)\s+/i, "")
    .trim();
  if (
    line &&
    /\d/.test(line) &&
    !/\d{5}/.test(line) &&
    /[\p{L}]/u.test(line) &&
    !/\b(today|tomorrow|days?|slot|kal|pin|date)\b|\d{4}-\d{2}-/.test(line)
  )
    out.line1 = line;
  return out;
}
export function masked(
  language: Language,
  signals: Prompt["signals"],
  draft: Slots,
  prior: Intent,
  proposal: boolean,
): Prompt {
  return {
    language,
    signals,
    present: fields.filter((k) => !!draft[k]),
    prior,
    proposal,
  };
}
