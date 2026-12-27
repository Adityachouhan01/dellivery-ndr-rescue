export const statuses = [
  "Needs review",
  "Awaiting reply",
  "Recovered",
  "With agent",
  "Opted out",
] as const;
export const reasons = [
  "Unreachable",
  "Address issue",
  "Reschedule",
  "Order refused",
  "COD not ready",
];
export type Shipment = {
  awb: string;
  name: string;
  city: string;
  brand: string;
  reason: string;
  status: (typeof statuses)[number];
  at: number;
  language: string;
  amount: number;
  messages: { sender: string; text: string; at: number }[];
  events: { label: string; at: number }[];
};
export type Snapshot = {
  rows: Shipment[];
  brands: Record<string, string>;
  metrics: {
    total: number;
    recovered: number;
    review: number;
    waiting: number;
  };
};
