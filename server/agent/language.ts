import type { Language } from "../llm/schema.js";
export function language(s: string, last: Language): Language {
  if (/\b(in english|english please)\b/.test(s)) return "en";
  if (/தமிழ்|[\u0b80-\u0bff]|\btamil\b/.test(s)) return "ta";
  if (/[\u0900-\u097f]|\bhindi\b/.test(s)) return "hi";
  if (
    /\b(hinglish|nahi|nahin|kal|aaj|chahiye|kardo|karo|mera|mujhe|bhai|bhejo|mat|karna|kijiye|hai|shaam|subah|dopehar|parso|kar do)\b/.test(
      s,
    )
  )
    return "hinglish";
  if (
    /\b(tomorrow|please|want|deliver|ordered|need|change|refund|discount|my|address is)\b/.test(
      s,
    )
  )
    return "en";
  return last;
}
export const say = (
  l: Language,
  en: string,
  hi: string,
  h: string,
  ta: string,
) => ({ en, hi, hinglish: h, ta })[l];
