import type { Language } from "../llm/schema.js";
import type { Write } from "../ledger.js";
import { say } from "./language.js";
export function replies(l: Language) {
  const t = (...args: [string, string, string, string]) => say(l, ...args);
  return {
    help: t(
      "How can I help with delivery?",
      "डिलीवरी में कैसे मदद करूँ?",
      "Delivery mein kaise help karun?",
      "டெலிவரிக்கு எப்படி உதவலாம்?",
    ),
    schedule: t(
      "Please choose a date within the next three days or today, except Sunday, and morning, afternoon or evening.",
      "आज से अगले तीन दिनों में रविवार छोड़कर तारीख और सुबह, दोपहर या शाम बताइए।",
      "Aaj se 3 din tak Sunday chhodkar date aur morning, afternoon ya evening batayein.",
      "இன்று முதல் மூன்று நாட்களுக்குள் ஞாயிறு தவிர தேதி மற்றும் காலை, மதியம் அல்லது மாலை தெரிவிக்கவும்.",
    ),
    address: t(
      "Please check the house number, street, landmark, city and serviceable six-digit PIN.",
      "घर नंबर, सड़क, लैंडमार्क, शहर और सेवा योग्य छह अंकों का पिन जाँचें।",
      "House number, street, landmark, city aur serviceable 6-digit PIN check karein.",
      "வீட்டு எண், தெரு, அடையாளம், நகரம் மற்றும் சேவை உள்ள ஆறு இலக்க அஞ்சல் குறியீட்டைச் சரிபார்க்கவும்.",
    ),
    cash: t(
      "Would you prefer an online payment link or another attempt?",
      "ऑनलाइन भुगतान लिंक या दोबारा डिलीवरी चाहेंगे?",
      "Online payment link ya dobara delivery chahiye?",
      "ஆன்லைன் கட்டண இணைப்பு அல்லது மீண்டும் டெலிவரி வேண்டுமா?",
    ),
    wanted: t(
      "Do you still want this order?",
      "क्या आप अब भी यह ऑर्डर चाहते हैं?",
      "Kya ab bhi order chahiye?",
      "இந்த ஆர்டர் இன்னும் வேண்டுமா?",
    ),
    contact: t(
      "We missed you. When can we try delivery again?",
      "संपर्क नहीं हो पाया। दोबारा डिलीवरी कब करें?",
      "Contact nahi hua. Phir delivery kab karein?",
      "தொடர்பு கொள்ள முடியவில்லை. மீண்டும் எப்போது வரலாம்?",
    ),
    review: t(
      "This needs a support review.",
      "सहायता टीम की समीक्षा चाहिए।",
      "Support team ka review chahiye.",
      "உதவிக் குழு பரிசீலிக்க வேண்டும்.",
    ),
    pending: t(
      "Your request is recorded. The shipment update is still pending.",
      "अनुरोध दर्ज है। शिपमेंट का बदलाव अभी बाकी है।",
      "Request note hui. Shipment update abhi pending hai.",
      "கோரிக்கை பதிவானது. மாற்றம் இன்னும் நிலுவையில் உள்ளது.",
    ),
    close_politely: t(
      "I’ll end this chat here. Support can help later.",
      "अभी बातचीत समाप्त करता हूँ। बाद में सहायता ले सकते हैं।",
      "Chat yahin band karte hain. Baad mein support le sakte hain.",
      "இங்கே முடிக்கிறேன். பின்னர் உதவியை அணுகலாம்.",
    ),
    no_promise: t(
      "I can’t promise a refund, discount or free delivery. I can help with delivery options.",
      "रिफंड, छूट या मुफ्त डिलीवरी का वादा नहीं कर सकता। डिलीवरी के विकल्प बता सकता हूँ।",
      "Refund, discount ya free delivery promise nahi kar sakta. Delivery options bata sakta hoon.",
      "பணம் திரும்புதல், தள்ளுபடி அல்லது இலவச டெலிவரிக்கு உறுதி தர முடியாது. டெலிவரிக்கு உதவலாம்.",
    ),
    remind: t(
      "One reminder. Would you like help with the delivery?",
      "एक याद दिलाना है। डिलीवरी में मदद चाहिए?",
      "Ek reminder. Delivery mein help chahiye?",
      "ஒரு நினைவூட்டல். டெலிவரிக்கு உதவி வேண்டுமா?",
    ),
  };
}
export function opening(l: Language, reason: string) {
  const r = replies(l);
  return (
    (
      {
        CUSTOMER_NOT_REACHABLE: r.contact,
        COD_NOT_READY: r.cash,
        ADDRESS_ISSUE: r.address,
        FUTURE_DELIVERY_REQUESTED: r.schedule,
        CUSTOMER_REFUSED: r.wanted,
      } as Record<string, string>
    )[reason] ?? r.help
  );
}
export function summary(l: Language, w: Write) {
  const t = (...args: [string, string, string, string]) => say(l, ...args);
  if (w.kind === "rto")
    return t(
      "Confirm returning this order to the sender?",
      "ऑर्डर वापस भेजने की पुष्टि करें?",
      "Order wapas bhejna confirm karein?",
      "ஆர்டரைத் திருப்பி அனுப்ப உறுதி செய்கிறீர்களா?",
    );
  if (w.kind === "prepaid")
    return t(
      "Request a payment link for this COD order?",
      "इस COD ऑर्डर का भुगतान लिंक मँगाएँ?",
      "COD order ke liye payment link mangayein?",
      "இந்த COD ஆர்டருக்கு கட்டண இணைப்பு கேட்கவா?",
    );
  const confirm = t(
    "Please confirm",
    "पुष्टि करें",
    "Confirm karein",
    "உறுதி செய்யவும்",
  );
  if (w.kind === "address")
    return confirm + " · " + Object.values(w.body).join(", ");
  if (w.kind === "reattempt") {
    const slot = {
      morning: t("morning", "सुबह", "subah", "காலை"),
      afternoon: t("afternoon", "दोपहर", "dopahar", "மதியம்"),
      evening: t("evening", "शाम", "shaam", "மாலை"),
    }[w.body.slot];
    return confirm + " · " + w.body.date + " IST · " + slot;
  }
  throw Error("Not confirmable");
}
