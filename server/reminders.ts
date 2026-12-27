import type { Shipment } from "../shared.js";
const reminders: Record<string, string> = {
  English: "Do you still need help with your delivery?",
  Hindi: "क्या आपको डिलीवरी में मदद चाहिए?",
  Hinglish: "Delivery mein help chahiye?",
  Tamil: "டெலிவரிக்கு உதவி வேண்டுமா?",
};
export function advance(rows: Shipment[], now = Date.now(), delay = 1800000) {
  for (const r of rows) {
    if (
      r.status !== "Awaiting reply" ||
      r.messages.some((m) => m.sender !== "Assistant")
    )
      continue;
    const last = r.messages.at(-1);
    if (!last || now - last.at < delay) continue;
    if (r.messages.length === 1) {
      r.messages.push({
        sender: "Assistant",
        text: reminders[r.language] || reminders.English,
        at: now,
      });
      r.events.push({ label: "Single reminder sent", at: now });
    } else {
      r.status = "Needs review";
      r.events.push({ label: "No response · queued for agent", at: now });
    }
  }
}
