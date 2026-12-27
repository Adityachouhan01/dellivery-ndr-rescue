import { it, expect } from "vitest";
import { advance } from "./reminders.js";
import { seed, act } from "./demo.js";
import { address } from "./integrations.js";
it("sends one reminder then queues review", () => {
  const row = seed()[1],
    t = row.messages[0].at;
  advance([row], t + 1799999);
  expect(row.messages).toHaveLength(1);
  advance([row], t + 1800000);
  advance([row], t + 1800000);
  expect(row.messages).toHaveLength(2);
  advance([row], t + 3600000);
  expect(row.status).toBe("Needs review");
  expect(row.messages).toHaveLength(2);
});
it.each([
  ["takeover", ""],
  ["customer", "STOP"],
  ["customer", "hello"],
])("suppresses reminders on %s %s", (action, text) => {
  const row = seed()[1];
  act(row, action, text);
  const length = row.messages.length;
  advance([row], Date.now() + 9999999);
  expect(row.messages).toHaveLength(length);
});
it("requires six digits and a landmark", () => {
  const input = {
    line1: "Unit 2",
    landmark: "Park",
    city: "Demo",
    pincode: "110001",
  };
  expect(address.safeParse(input).success).toBe(true);
  expect(address.safeParse({ ...input, pincode: "12345" }).success).toBe(false);
  expect(address.safeParse({ ...input, landmark: "" }).success).toBe(false);
});
