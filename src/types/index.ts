import type { Case, list, history } from "../../server/ops/shipments.js";
import type { metrics, health } from "../../server/ops/metrics.js";
import type { Brand } from "../../server/ops/brands.js";
import type { Evidence } from "../../server/ops/evidence.js";
export type { Case, Brand, Evidence };
export type Page = Awaited<ReturnType<typeof list>>;
export type Stats = Awaited<ReturnType<typeof metrics>>;
export type Health = Awaited<ReturnType<typeof health>>;
export type History = Awaited<ReturnType<typeof history>>;
import type { Card, Order } from "../../server/agent/cards.js";
export type { Card, Order };
export type Messages = {
  items: {
    card?: Card;
    internal?: boolean;
    seq: number;
    sender: string;
    text: string;
    at: string;
  }[];
  more: boolean;
};
export type Detail = Messages & { row: Case; order: Order };
export type Chat = Messages &
  Pick<
    Case,
    | "intent"
    | "version"
    | "revision"
    | "owner"
    | "state"
    | "restriction"
    | "brand"
    | "awb"
    | "language"
  > & {
    reason: string;
    controlled: boolean;
    review?: boolean;
    expires?: string;
    order: Order;
    dates: string[];
    action: string;
    kind: string;
    evidence: string;
    session: string;
    support: string;
    tone: string;
    verified: string;
  };
export type Session = {
  role: string;
  review?: boolean;
  expires?: string;
  mode: "persistent-fixtures" | "controlled";
  caseId?: string;
  archive: boolean;
};
