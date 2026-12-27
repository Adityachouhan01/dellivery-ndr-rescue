import { reasons, type Shipment } from "../shared.js";
const greetings = [
  "We missed you. When can we try delivery again?",
  "डिलीवरी के लिए पता जाँचने में मदद चाहिए।",
  "Delivery ke liye kaunsa din aur slot sahi rahega?",
  "இந்த ஆர்டர் உங்களுக்கு வேண்டுமா?",
  "Cash unavailable? Would you prefer to pay online?",
];
const answers = [
  "Please connect me to a person.",
  "मुझे किसी से बात करनी है।",
  "Agent se baat karni hai.",
  "உதவி வேண்டும்.",
  "Can I speak with someone?",
];
export function seed(): Shipment[] {
  return Array.from({ length: 156 }, (_, i) => {
    const n = i % 12,
      r = (i * 7 + Math.floor(i / 6)) % 5;
    const at = Date.now() - 600000 - i * 4200000 - Math.sin(i / 4) * 13500000;
    const status =
      i % 13 === 0 || i % 13 === 4
        ? "Needs review"
        : i % 13 === 9
          ? "With agent"
          : i % 13 === 11
            ? "Opted out"
            : (i % 13) % 3 === 1
              ? "Awaiting reply"
              : "Recovered";
    const messages = [
      { sender: "Assistant", text: greetings[r], at: at + 60000 },
    ];
    if (status !== "Awaiting reply")
      messages.push({
        sender: "Customer",
        text:
          status === "Opted out"
            ? "STOP"
            : status === "Recovered"
              ? ["Tomorrow morning", "पता सही है", "Kal morning", "ஆம்", "Yes"][r]
              : answers[r],
        at: at + 180000,
      });
    return {
      awb: "DLV" + (8042936701 - i * 173),
      name: [
        "Aarav S.",
        "Meera R.",
        "Kabir D.",
        "Ananya K.",
        "Rohan B.",
        "Priya M.",
        "Arjun N.",
        "Isha V.",
        "Neha P.",
        "Dev J.",
        "Vikram G.",
        "Diya A.",
      ][n],
      city: ["Delhi", "Mumbai", "Chennai", "Pune", "Jaipur", "Lucknow"][n % 6],
      brand: ["Northline", "Studio Oak", "Forma"][Math.floor(i / 2) % 3],
      reason: reasons[r],
      status,
      at,
      amount: 499 + ((i * 337) % 2600),
      language: ["English", "Hindi", "Hinglish", "Tamil", "English"][r],
      messages,
      events: [
        { label: "Delivery attempt failed", at },
        { label: "Chat opened", at: at + 60000 },
        {
          label: status === "Recovered" ? "Simulated recovery action" : status,
          at: at + 240000,
        },
      ],
    };
  });
}
export function metrics(rows: Shipment[]) {
  const count = (s: string) => rows.filter((x) => x.status === s).length;
  return {
    total: rows.length,
    recovered: count("Recovered"),
    review: count("Needs review"),
    waiting: count("Awaiting reply"),
  };
}
export function act(row: Shipment, action: string, text: string) {
  const at = Date.now();
  if (row.status === "Opted out") return false;
  const event = (label: string) => row.events.push({ label, at });
  if (action === "customer" && /\bstop\b|रोकें|நிறுத்து/i.test(text)) {
    row.status = "Opted out";
    row.messages.push({ sender: "Customer", text, at });
    event("STOP · messaging blocked");
    return true;
  }
  if (row.status === "Recovered") return false;
  if (action === "takeover") {
    if (row.status === "With agent") return false;
    row.status = "With agent";
    event("Agent took over");
    return true;
  }
  if (
    action === "agent" &&
    (row.status !== "With agent" ||
      /discount|refund|free delivery|otp|bank|card/i.test(text))
  )
    return false;
  row.messages.push({
    sender: action === "agent" ? "Agent" : "Customer",
    text,
    at,
  });
  event(action === "agent" ? "Agent replied" : "Customer replied");
  if (action === "customer" && row.status === "Awaiting reply") {
    row.status = "Needs review";
    event("Routed to review");
  }
  return true;
}
