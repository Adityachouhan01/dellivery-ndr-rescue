import { DemoTools } from "./Scenarios.js";
import { useRef, useState, useEffect } from "react";
import {
  ArrowLeft,
  PackageCheck,
  ShieldCheck,
  X,
  MessageCircle,
  Package,
} from "lucide-react";
import { useData, refresh } from "../hooks/useData.js";
import { State, closed, title } from "../components/ui.js";
import type { Chat } from "../types/index.js";
import { MessagesView, Composer } from "../components/Thread.js";
import { Product, choices, Feedback, notice } from "../components/Cards.js";
import { request } from "../services/api.js";

function Sheet({
  kind,
  initial,
  close,
}: {
  kind: string;
  initial: Chat;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, fail] = useState(""),
    [busy, set] = useState(false),
    [simulated, finish] = useState(false);
  const id = useRef(crypto.randomUUID());
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const amount = initial.order.product?.amount;
  async function submit(form: FormData) {
    if (busy) return;
    if (kind === "simulate") {
      finish(true);
      return;
    }
    if (kind === "details") {
      close();
      return;
    }
    const f = (name: string) => String(form.get(name) ?? "").trim();
    const message =
      kind === "reattempt"
        ? f("day") + " " + f("slot")
        : kind === "address"
          ? f("line") +
            ", near " +
            f("landmark") +
            ", city " +
            f("city") +
            ", PIN " +
            f("pin")
          : kind === "prepaid"
            ? "I want to pay online"
            : kind === "rto"
              ? "Return this order"
              : "Show my order";
    set(true);
    fail("");
    try {
      await request("chat/messages", {
        text: message,
        clientId: id.current,
        version: initial.version,
        revision: initial.revision,
        session: initial.session,
      });
      close();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      set(false);
      refresh();
    }
  }
  const label = choices.find((x) => x[0] === kind)?.[1];
  return (
    <dialog
      ref={ref}
      onCancel={close}
      aria-label={label ?? "Order information"}
      className="sheet"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit(new FormData(e.currentTarget));
        }}
      >
        <div className="row">
          <h2>
            {label ??
              (kind === "simulate" ? "Payment simulation" : "Your order")}
          </h2>
          <div className="grow" />
          <button type="button" aria-label="Close" onClick={close}>
            <X size={18} />
          </button>
        </div>
        {kind === "details" && <Product order={initial.order} />}
        {kind === "reattempt" && (
          <>
            <p>
              Choose an available delivery window in India Standard Time.
              Sundays are excluded.
            </p>
            <label>
              Delivery date
              <select name="day" required>
                {initial.dates.map((d) => (
                  <option key={d} value={d}>
                    {new Date(d + "T00:00:00+05:30").toLocaleDateString(
                      "en-IN",
                      {
                        timeZone: "Asia/Kolkata",
                        weekday: "long",
                        day: "numeric",
                        month: "short",
                      },
                    )}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Time slot
              <select name="slot">
                {["morning", "afternoon", "evening"].map((v) => (
                  <option key={v} value={v}>
                    {title(v)}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {kind === "address" && (
          <>
            <p>
              Use sample details only. Demo serviceable PINs include 110001,
              560001, 600001 and 400001.
            </p>
            {["House number and street", "Landmark", "City", "Pincode"].map(
              (name, i) => (
                <label key={name}>
                  {name}
                  <input
                    name={["line", "landmark", "city", "pin"][i]}
                    required
                    autoComplete="off"
                    maxLength={i === 3 ? 6 : 70}
                    pattern={
                      i === 3
                        ? "[1-9][0-9]{5}"
                        : i === 0
                          ? "(?=.*[0-9])[^,]{4,70}"
                          : "[^,]{2,70}"
                    }
                    inputMode={i === 3 ? "numeric" : "text"}
                  />
                </label>
              ),
            )}
          </>
        )}
        {kind === "prepaid" && (
          <p>
            Request online payment for{" "}
            {amount ? "₹" + amount : "this cash-on-delivery order"}. No money
            will be collected. The next step requires your confirmation.
          </p>
        )}
        {kind === "rto" && (
          <p>
            Returning this order sends it back to the seller and ends delivery
            attempts. Close this window to keep your delivery unchanged.
          </p>
        )}
        {kind === "simulate" && (
          <p>
            {simulated
              ? "Simulation finished. No funds moved. Your payment status remains pending."
              : "Try a sample checkout" +
                (amount ? " for ₹" + amount : "") +
                ". No money or financial details are collected."}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {simulated ? (
          <button type="button" className="primary" onClick={close}>
            Done
          </button>
        ) : (
          <button className="primary" disabled={busy}>
            {kind === "details"
              ? "Close details"
              : kind === "simulate"
                ? "Simulate checkout"
                : kind === "address"
                  ? "Check serviceability"
                  : kind === "rto"
                    ? "Review return"
                    : "Review request"}
          </button>
        )}
      </form>
    </dialog>
  );
}
export default function CustomerChat({
  standalone = false,
}: {
  standalone?: boolean;
}) {
  const { data, error } = useData<Chat>("chat", 3000);
  const binding = useRef("");
  const [sheet, show] = useState<{ kind: string; initial: Chat }>(),
    [issue, fail] = useState("");
  if (data && !binding.current) binding.current = data.session;
  if (!data || binding.current !== data.session)
    return (
      <main className="auth">
        <section className="panel">
          <h2>Customer session</h2>
          {data ? (
            <p>
              Session changed. <a href="/customer">Open selected test order</a>
            </p>
          ) : (
            <State error={error} />
          )}
          <a href={standalone ? "/" : "/ops/inbox"}>
            {standalone ? "Return home" : "Return to inbox"}
          </a>
        </section>
      </main>
    );
  const blocked = data.restriction !== "Eligible",
    locked =
      closed(data.state) || ["PENDING", "UNCERTAIN"].includes(data.state);
  const available =
    !blocked && !locked && !error && data.owner === "BOT" && !data.controlled;
  const choose = (kind: string) => {
    if (kind === "order" || kind === "human") {
      fail("");
      request("chat/messages", {
        text: kind === "order" ? "Show my order" : "human agent please",
        version: data.version,
        revision: data.revision,
        session: data.session,
        clientId: crypto.randomUUID(),
      })
        .catch((e) => fail(e.message))
        .finally(refresh);
    } else show({ kind, initial: data });
  };
  const pending = data.order.payment === "PREPAID_PENDING";
  return (
    <main className={"portal " + (standalone ? "independent" : "preview")}>
      <Feedback data={data} error={error} />
      {standalone && (
        <div className="delivery">
          <a href="/" className="mark">
            <span>
              <PackageCheck />
            </span>
            Dellivery
          </a>
          <p className="overline">Delivery overview</p>
          <Product order={data.order} />
          {available && (
            <>
              <h2>Delivery options</h2>
              <div className="options">
                {choices.map(([k, t, I]) => (
                  <button key={k} onClick={() => choose(k)}>
                    <I />
                    {t}
                  </button>
                ))}
              </div>
              <button className="connect" onClick={() => choose("human")}>
                <MessageCircle />
                Talk to support
              </button>
            </>
          )}
          <small>
            Private demo · Synthetic shipment
            <br />
            Please use sample information only.
          </small>
        </div>
      )}
      <section>
        <div className="chatbar">
          <a
            href={standalone ? "/" : "/ops/inbox/" + data.session}
            aria-label={standalone ? "Home" : "Back to inbox"}
          >
            <ArrowLeft />
          </a>
          <PackageCheck />
          <div>
            {data.support}
            <small>
              {data.brand} · {title(data.language)} ·{" "}
              {data.owner === "BOT"
                ? "Delivery assistant"
                : data.owner === "QUEUE"
                  ? "Waiting for support"
                  : "Human support"}
            </small>
          </div>
          <div className="grow" />
          <button aria-label="View order" onClick={() => choose("details")}>
            <Package size={17} /> Order
          </button>
        </div>
        {standalone && data.review ? (
          <DemoTools data={data} />
        ) : (
          <div className="privacy">
            <ShieldCheck />
            {data.controlled
              ? "Controlled TMS sandbox"
              : "Local simulation"} · {data.awb.slice(-8)} · Test only
          </div>
        )}
        {error && <State error={error} />}
        {issue && <p role="alert">{issue}</p>}
        <MessagesView
          customer
          base="chat"
          data={data}
          onChoose={available ? choose : undefined}
        />
        {data.verified && (
          <div className="result">
            {data.verified}{" "}
            {data.controlled ? "(Verified sandbox)" : "(Simulation)"}
          </div>
        )}
        {pending && !blocked && (
          <div className="pendingPay">
            Payment pending · No approved link available. Contact support before
            paying.
            {data.review && !data.controlled && (
              <button onClick={() => choose("simulate")}>
                Try payment simulation
              </button>
            )}
          </div>
        )}
        {blocked ? (
          <p className="hint">
            {data.restriction === "Suppressed"
              ? "Messages stopped."
              : "Messaging unavailable."}
          </p>
        ) : (
          <>
            {locked && !data.verified && (
              <p className="hint">{notice(data) || "Conversation closed."}</p>
            )}
            {available && data.state !== "CONFIRMING" && (
              <div className="tools10">
                {choices.map(([k, t, I]) => (
                  <button key={k} onClick={() => choose(k)}>
                    <I size={15} />
                    {t}
                  </button>
                ))}
                <button onClick={() => choose("human")}>Talk to support</button>
              </div>
            )}
            <Composer
              customer
              data={data}
              path="chat/messages"
              locked={locked}
            />
          </>
        )}
      </section>
      {sheet && <Sheet {...sheet} close={() => show(undefined)} />}
    </main>
  );
}
