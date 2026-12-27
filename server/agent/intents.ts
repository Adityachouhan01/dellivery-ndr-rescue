import type { Intent } from "../llm/schema.js";
import type { Prompt } from "./prompts.js";
import type { Slots } from "./privacy.js";
export const stop = (s: string) =>
  !/^(?:(?:gift|order|parcel) )?(?:cancel|return|rto) mat (?:karna|karo)[.! ]*$/.test(
    s,
  ) &&
  /\b(stop(?! wasting)|unsubscribe|opt[ -]?out|no more messages|do not (contact|message|call)|don['’]?t (contact|message|call)|mat (bhej\w*|kar\w*)|message mat karna|band kar\w*|remove me|leave me alone)\b|बंद कर|मत (भेज|संपर्क)|(?:मैसेज|फ़ोन|कॉल|संदेश) मत कर|संपर्क न|रोक दो|मैसेज बंद|संदेश बंद|நிறுத்த|அனுப்பாத|தொடர்பு கொள்ள வேண்டாம்/.test(
    s,
  );
export const yes = (s: string) =>
  /^(yes|yep|ok(?:ay)?|confirm(?:ed)?|sure|correct|haan?|han|ha+|ji|theek hai|ठीक है|हाँ|हां|जी|पक्का|ஆம்|சரி|ஆமாம்)(?:[ ,]+(?:correct|sahi hai|सही है|சரி|please|confirm|do it|go ahead|kar do|kardo|जी|कर दो|செய்யுங்கள்))?[.! ]*$/i.test(
    s,
  );
export function classify(s: string, slots: Slots, prior: Intent) {
  const signals: Prompt["signals"] = [];
  if (yes(s)) signals.push("AFFIRM");
  if (/instead|actually|change|correction|badal|बदल|மாற்ற/.test(s))
    signals.push("EDIT");
  if (/\b(no(?!\.)|not|nahi|nahin|never)\b|नहीं|வேண்டாம்/.test(s))
    signals.push("NEGATION");
  if (
    /refund|money back|discount|free delivery|cashback|रिफंड|रिफ़ंड|छूट|மீளளி|தள்ளுபடி|பணம் திரும்ப|இலவச/.test(
      s,
    )
  )
    signals.push("REFUND");
  if (
    /\bworst\b|பயனற்ற|idiot|pagal|bekaar|बेकार|stupid|useless|shut up|bakwaas|bakwas|bewakoof|बेवकूफ|बकवास|முட்டாள்|மோசமான/.test(
      s,
    )
  )
    signals.push("ABUSE");
  if (
    /human|speak to (an )?agent|operator|इंसान|மனித|not mine|wrong order|not my order|whose order|don't recognize|did not place|didn't place|confused about|support agent|प्रतिनिधि|உதவியாளர்/.test(
      s,
    )
  )
    signals.push("HELP");
  if (
    /(?:don['’]?t|do not|never|not|no|mat|मत)(?: really)? (return|cancel|rto|prepaid|pay|reschedule|deliver|वापस)|(?:cancel|return|rto) mat kar|திருப்பி அனுப்ப வேண்டாம்/.test(
      s,
    )
  )
    signals.push("AMBIGUOUS");
  if (
    /refuse|return (it|this|the|to)|send (it )?back|cancel (it|my|order|this)|रद्द|ரத்து|nahi\w* (?:kiya|chahiye)|\brto\b|not (want|order)|never ordered|didn['’]?t order|don['’]?t want|nahi chahiye|nahi kiya|wapas|वापस|नहीं चाहिए|नहीं किया|வேண்டாம்|திருப்பி|செய்யவில்லை/.test(
      s,
    )
  )
    signals.push("REFUSAL");
  if (
    /prepaid|onl[iy]ne|onlne|on line|online|payment link|pay now|upi|ऑनलाइन|पेमेंट|ஆன்லைன|ஆன்லைன்|லிங்க்/.test(
      s,
    )
  )
    signals.push("PAY_LINK");
  if (
    /address|pincode|pin code|landmark|flat |house |पता|पिनकोड|முகவரி|பின்கோடு/.test(
      s,
    ) ||
    slots.city ||
    slots.pincode ||
    slots.landmark ||
    slots.line1
  )
    signals.push("LOCATION");
  if (
    slots.date !== undefined ||
    /reschedul|another day|later|बाद में|பிறகு/.test(s)
  )
    signals.push("ASK_DATE");
  if (slots.slot !== undefined) signals.push("HAS_SLOT");
  if (
    /\bmatch\b|मैच|மேட்ச்|recommend|weather|cricket|movie|joke|politics|score|मौसम|क्रिकेट|வானிலை|சினிமா/.test(
      s,
    )
  )
    signals.push("UNRELATED");
  if (
    signals.includes("REFUSAL") &&
    /\?|\b(if|maybe|thinking|policy|instead of|not sure|mat|nahi chahiye kya)\b|मत भेजना|வேண்டாமா/.test(
      s,
    )
  )
    signals.push("AMBIGUOUS");
  if (
    signals.includes("REFUSAL") &&
    /\b(not to|avoid|undo|without|do not want to) (return|cancel)|वापस नहीं|वापस मत|ரத்து வேண்டாம்/.test(
      s,
    )
  )
    signals.push("AMBIGUOUS");
  const has = (x: Prompt["signals"][number]) => signals.includes(x);
  const actions: Intent[] = [];
  if (has("LOCATION")) actions.push("address_update");
  if (has("ASK_DATE") || has("HAS_SLOT")) actions.push("reattempt");
  if (has("PAY_LINK")) actions.push("prepaid");
  if (has("REFUSAL")) actions.push("rto");
  const intent: Intent = has("HELP")
    ? "review"
    : has("REFUND")
      ? "no_promise"
      : has("ABUSE")
        ? "close_politely"
        : has("UNRELATED")
          ? "redirect"
          : has("AMBIGUOUS") || actions.length > 1
            ? "clarify"
            : (actions[0] ?? (has("AFFIRM") ? prior : "redirect"));
  return { signals, intent };
}
