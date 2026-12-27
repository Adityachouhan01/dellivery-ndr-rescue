import { LoaderCircle, RefreshCw, Inbox } from "lucide-react";
import { refresh } from "../hooks/useData.js";
import type { ReactNode } from "react";
export const names: Record<string, string> = {
  friendly: "Friendly",
  formal: "Formal",
  neutral: "Neutral",
  en: "English",
  hi: "Hindi",
  ta: "Tamil",
  hinglish: "Hinglish",
  CUSTOMER_NOT_REACHABLE: "Unreachable",
  ADDRESS_ISSUE: "Address issue",
  FUTURE_DELIVERY_REQUESTED: "Future delivery",
  COD_NOT_READY: "COD not ready",
  CUSTOMER_REFUSED: "Customer refused",
  BOT: "AI agent",
  HUMAN: "Operator",
  QUEUE: "Review queue",
  NDR: "NDR",
  OPTED_OUT: "Opted out",
  CONTACTED: "Contacted",
  CONFIRMING: "Confirming",
  REVIEW: "In review",
  SUPPRESSED: "Suppressed",
  VERIFIED: "Verified",
  reattempt: "Reschedule",
  address: "Address correction",
  prepaid: "Prepaid conversion",
  rto: "RTO",
  RTO_CONFIRMED: "RTO confirmed",
  COD: "COD",
  PREPAID_PENDING: "Prepaid pending",
  NONE: "No action",
};
export const title = (v: string) =>
  names[v] ??
  (v
    ? v.charAt(0).toUpperCase() + v.slice(1).toLowerCase().replaceAll("_", " ")
    : "—");
export const date = (v: string | number) =>
  new Date(v).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
export function Status({ v }: { v: string }) {
  return (
    <span className={"status s-" + v.replaceAll(" ", "-")}>
      <i />
      {title(v)}
    </span>
  );
}
export function State({
  error,
  empty = false,
}: {
  error?: Error;
  empty?: boolean;
}) {
  return (
    <div className="notice" role="status">
      {error ? (
        <>
          {error.message}
          <button onClick={refresh}>
            <RefreshCw /> Retry
          </button>
        </>
      ) : empty ? (
        <>
          <Inbox /> No matching records
        </>
      ) : (
        <>
          <LoaderCircle className="spin" /> Loading workspace…
        </>
      )}
    </div>
  );
}
export function Select({
  label,
  options,
  value,
  change,
  all = true,
}: {
  label: string;
  options: readonly string[];
  value: string;
  change: (s: string) => void;
  all?: boolean;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => change(e.target.value)}
    >
      {all && <option value="">All {label.toLowerCase()}</option>}
      {options.map((v) => (
        <option key={v} value={v}>
          {names[v] ?? v}
        </option>
      ))}
    </select>
  );
}
export function Heading({
  name,
  info,
  children,
}: {
  name: string;
  info: string;
  children?: ReactNode;
}) {
  return (
    <div className="heading">
      <div>
        <h1>{name}</h1>
        <p>{info}</p>
      </div>
      <div className="row">{children}</div>
    </div>
  );
}
export function BrandMark({ brand }: { brand: string }) {
  return (
    <span className="brand">
      <b className={"b-" + brand}>{brand[0]}</b>
      {brand}
    </span>
  );
}
export const closed = (state: string) =>
  ["VERIFIED", "OPTED_OUT", "CLOSED"].includes(state);
export const langs = ["en", "hi", "hinglish", "ta"];
export const reasons = [
  "CUSTOMER_NOT_REACHABLE",
  "FUTURE_DELIVERY_REQUESTED",
  "ADDRESS_ISSUE",
  "COD_NOT_READY",
  "CUSTOMER_REFUSED",
];
export const states = [
  "NEW",
  "CONTACTED",
  "COLLECTING",
  "CONFIRMING",
  "PENDING",
  "REMINDED",
  "REVIEW",
  "VERIFIED",
  "OPTED_OUT",
  "UNCERTAIN",
  "CLOSED",
];
