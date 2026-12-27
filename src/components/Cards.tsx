import { useEffect, useState } from "react";
import {
  Package,
  CheckCircle2,
  CalendarDays,
  MapPin,
  CreditCard,
  Undo2,
  Info,
} from "lucide-react";
import type { Order, Card, Case, Chat } from "../types/index.js";
import { title } from "./ui.js";
export const choices = [
  ["reattempt", "Reschedule", CalendarDays],
  ["address", "Correct address", MapPin],
  ["prepaid", "Pay online", CreditCard],
  ["rto", "Return order", Undo2],
] as const;
export function Product({ order: o }: { order: Order }) {
  const p = o.product;
  return (
    <div className="product">
      <div>
        <span>
          <Package />
        </span>
        <div>
          <small>{o.brand}</small>
          <strong>{p?.name ?? "Shipment details"}</strong>
        </div>
      </div>
      {p && (
        <p>
          SKU {p.sku} · Qty {p.quantity}
          {p.orderId && (
            <>
              <br />
              Order {p.orderId}
            </>
          )}
          {p.more?.map((x, i) => (
            <span key={i}>
              <br />
              {x.name} · SKU {x.sku} · Qty {x.quantity}
            </span>
          ))}
        </p>
      )}
      <div className="orderline">
        <span>AWB</span>
        <strong>{o.awb}</strong>
      </div>
      <div className="orderline">
        <span>Shipment</span>
        <strong>
          {o.status === "NDR" ? "Delivery attempted" : title(o.status)}
        </strong>
      </div>
      {o.next && (
        <div className="orderline">
          <span>New slot</span>
          <strong>
            {o.next.date} · {title(o.next.slot)} IST
          </strong>
        </div>
      )}
      <div className="orderline">
        <span>
          {o.payment === "COD" ? "Cash on delivery" : title(o.payment)}
        </span>
        <strong>
          {p ? "₹" + p.amount.toLocaleString("en-IN") : "Amount unavailable"}
        </strong>
      </div>
    </div>
  );
}
export function Rich({
  card: c,
  text,
  onChoose,
}: {
  card?: Card;
  text: string;
  onChoose?: (s: string) => void;
}) {
  if (!c) return <>{text}</>;
  if (c.type === "order") return <Product order={c.order} />;
  if (c.type === "quick")
    return (
      <>
        {text}
        {onChoose && (
          <button className="smallcta" onClick={() => onChoose("order")}>
            Show my order
          </button>
        )}
      </>
    );
  const action = "kind" in c ? choices.find((x) => x[0] === c.kind) : undefined;
  const Icon = c.type === "result" ? CheckCircle2 : (action?.[2] ?? Info);
  return (
    <div className={"rich " + c.type}>
      <strong>
        <Icon size={16} />
        {c.type === "result"
          ? "Verified update"
          : c.type === "confirm"
            ? "Review change"
            : (action?.[1] ?? "Update")}
      </strong>
      {text}
      {onChoose && c.type === "request" && (
        <button className="smallcta" onClick={() => onChoose(c.kind)}>
          {action?.[1]}
        </button>
      )}
    </div>
  );
}
export function notice(
  x: Pick<Case, "state" | "action" | "owner" | "evidence" | "restriction">,
) {
  if (x.restriction === "Suppressed")
    return "Messages stopped. Customer opted out.";
  if (x.action === "REJECTED" || x.action === "CANCELED")
    return "Request rejected. No change verified.";
  if (
    x.state === "PENDING" ||
    ["UNCERTAIN", "REVIEW", "DISPATCHING"].includes(x.action)
  )
    return "Awaiting verification. Do not repeat the request.";
  if (x.state === "VERIFIED" && x.action === "VERIFIED")
    return (
      (
        {
          REATTEMPT_SCHEDULED: "Reschedule verified",
          ADDRESS_UPDATED: "Address update verified",
          PAYMENT_LINK_SENT: "Payment request initiated · Payment pending",
          RTO_CONFIRMED: "Return to sender confirmed",
        } as Record<string, string>
      )[x.evidence] ?? ""
    );
  if (x.owner === "HUMAN") return "A support agent has taken over.";
  return x.owner === "QUEUE" ? "Waiting for a support agent." : "";
}
export function Feedback({
  data,
  error,
}: {
  data: Case | Chat;
  error?: unknown;
}) {
  const message = error
    ? "Connection interrupted. Refresh to verify the latest state."
    : notice(data);
  const [visible, set] = useState("");
  useEffect(() => {
    set(message);
    const id = setTimeout(() => set(""), 4400);
    return () => clearTimeout(id);
  }, [message]);
  return (
    <div className="flash" role="status" aria-live="polite">
      {visible}
    </div>
  );
}
