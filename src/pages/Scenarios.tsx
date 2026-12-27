import { useEffect, useState, useRef } from "react";
import {
  Headphones,
  Backpack,
  Flower2,
  Watch,
  ArrowRight,
  Layers,
  RotateCcw,
  X,
} from "lucide-react";
import { useData, refresh } from "../hooks/useData.js";
import { request } from "../services/api.js";
import type { Chat, Order } from "../types/index.js";
import { State, title } from "../components/ui.js";
import "./scenarios.css";
export function confirmFresh(e: { preventDefault: () => void }) {
  if (
    !window.confirm(
      "Start a new demo? You will lose access to this set of orders in all paired tabs. To keep them, cancel and choose a new scenario.",
    )
  )
    e.preventDefault();
}
export function Clock11({ expires }: { expires?: string }) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => set(Date.now()), 10000);
    return () => clearInterval(t);
  }, []);
  if (!expires) return null;
  const mins = Math.ceil((Date.parse(expires) - now) / 60000);
  return (
    <span className={"time11" + (mins <= 5 ? " ending" : "")} role="status">
      {mins <= 0
        ? "Demo expired"
        : (mins <= 5 ? "Ending · " : "Demo · ") + mins + " min left"}
    </span>
  );
}
const picker = "/review/scenarios";
const languages = {
  en: "English",
  hi: "Hindi",
  hinglish: "Hinglish",
  ta: "Tamil",
};
const icons = [Headphones, Backpack, Flower2, Watch];
const examples = [
  [
    "Reschedule",
    1,
    "Choose a day and time after a missed attempt. Confirm to save the new slot.",
  ],
  [
    "Correct an address",
    2,
    "Enter a sample address with a landmark and PIN 110001. Review it before confirming.",
  ],
  [
    "Switch to prepaid",
    3,
    "Choose Pay online and confirm. The sample checkout keeps payment pending.",
  ],
  [
    "Customer refusal",
    4,
    "Choose Return order. Review the consequences, then decline or confirm.",
  ],
  [
    "Future delivery",
    0,
    "Pick a later date within three days. Sundays are excluded.",
  ],
  [
    "STOP",
    1,
    "Press Stop messages and reload to verify that suppression persists.",
  ],
  [
    "Human takeover",
    1,
    "Choose Talk to support, then open the operator tab and take over the case.",
  ],
  [
    "No response",
    1,
    "Leave the chat unanswered. In Demo tools advance the timer twice to see the reminder and support queue.",
  ],
] as const;
type Item = {
  id: string;
  order: Order;
  state: string;
  language: string;
  reason: string;
  restriction: string;
};
type Library = {
  orders: Item[];
  current: string;
  catalog: { name: string; brand: string; sku: string; amount: number }[];
  reasons: string[];
  max: number;
  expires: string;
};
function useCommand(current: string) {
  const [busy, set] = useState(false),
    [error, fail] = useState("");
  async function run(op: string, body: object) {
    if (busy) return;
    set(true);
    fail("");
    try {
      await request("chat/demo/" + op, { op, current, ...body });
      refresh();
      if (op !== "tick") location.assign("/customer");
      else set(false);
    } catch (e) {
      fail((e as Error).message);
      set(false);
      refresh();
    }
  }
  return { busy, error, run };
}
export function Scenarios() {
  const { data, error } = useData<Library>("chat/demo/orders");
  const [sku, choose] = useState("WAVE-01"),
    [which, pick] = useState(0),
    [language, lang] = useState("en"),
    [query, search] = useState("");
  const { busy, error: issue, run } = useCommand(data?.current ?? "");
  useEffect(() => {
    if (data && location.search === "?orders=1")
      document.getElementById("orders")?.scrollIntoView();
  }, [data?.current]);
  if (!data)
    return (
      <main className="auth">
        <section className="panel">
          <State error={error} />
          <a href="/">Home</a>
        </section>
      </main>
    );
  const reason = data.reasons[examples[which][1]];
  const rows = data.orders.filter(({ order: o }) =>
    [o.awb, o.product?.sku, o.brand, o.product?.name].some((x) =>
      x?.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  );
  const full = data.orders.length >= data.max;
  return (
    <main className="lab">
      <div>
        <nav>
          <a href="/">← Dellivery</a>
          <Clock11 expires={data.expires} />
          <a href="/review">Operator workspace ↗</a>
        </nav>
        <h1>Try a delivery scenario</h1>
        <p>
          Start a new conversation or reopen a test order. Your earlier results
          stay in this demo.
        </p>
        <section>
          <h2>1 · Choose a product and brand</h2>
          <div className="products10">
            {data.catalog.map((p, i) => {
              const Icon = icons[i];
              return (
                <button
                  key={p.sku}
                  aria-pressed={sku === p.sku}
                  onClick={() => choose(p.sku)}
                >
                  <Icon />
                  <small>{p.brand}</small>
                  <strong>{p.name}</strong>
                  <small>
                    {p.sku} · ₹{p.amount}
                  </small>
                </button>
              );
            })}
          </div>
          <h2>2 · Choose a scenario</h2>
          <div className="modes10">
            {examples.map(([name], i) => (
              <button
                key={name}
                aria-pressed={which === i}
                onClick={() => pick(i)}
              >
                {name}
              </button>
            ))}
          </div>
          <p className="tip10">{examples[which][2]}</p>
          <div className="config10">
            <label>
              Delivery failure reason
              <select
                value={reason}
                onChange={(e) =>
                  pick(
                    examples.findIndex(
                      (x) => data.reasons[x[1]] === e.target.value,
                    ),
                  )
                }
              >
                {data.reasons.map((r) => (
                  <option key={r} value={r}>
                    {title(r)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Conversation language
              <select value={language} onChange={(e) => lang(e.target.value)}>
                {Object.entries(languages).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="primary"
              disabled={busy || full}
              onClick={() => run("create", { sku, reason, language })}
            >
              Start new conversation <ArrowRight />
            </button>
          </div>
          {full && (
            <p>Order limit reached. Open a saved order or start a new demo.</p>
          )}
          {(issue || error) && <p role="alert">{issue || error?.message}</p>}
        </section>
        <section id="orders">
          <p className="allow11">
            {data.max - data.orders.length} new shipments remaining · Local
            simulation
          </p>
          <h2>
            My test orders · {data.orders.length}/{data.max}
          </h2>
          <input
            type="search"
            aria-label="Find test orders"
            placeholder="Search by synthetic AWB, SKU, product or brand"
            value={query}
            onChange={(e) => search(e.target.value)}
            maxLength={60}
          />
          {rows.map(({ id, order: o, state, language, restriction }) => (
            <button
              key={id}
              className="saved10"
              disabled={busy}
              onClick={() => run("select", { id })}
            >
              <span>
                {o.brand} · {o.product?.name}
                <small>
                  {o.awb} · {o.product?.sku} · {language.toUpperCase()}
                </small>
              </span>
              <span>
                {id === data.current ? "Current · " : ""}
                {title(restriction === "Suppressed" ? restriction : state)}
                <small>
                  {title(o.status)} · {title(o.payment)}
                </small>
              </span>
              <ArrowRight />
            </button>
          ))}
          {!rows.length && <p>No matching orders in this demo.</p>}
        </section>
        <p>
          Sessions last 30 minutes. Starting a new demo ends access to this set.{" "}
          <a onClick={confirmFresh} href="/review?fresh=1">
            Start a new demo
          </a>
        </p>
      </div>
    </main>
  );
}
export function DemoTools({ data: d }: { data: Chat }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { busy, error, run } = useCommand(d.session);
  const [full, limit] = useState(false);
  const done = !!d.verified || d.restriction === "Suppressed";
  const repeat = () =>
    run("create", {
      sku: d.order.product?.sku,
      reason: d.reason,
      language: d.language,
    });

  return (
    <div className="demo10">
      <Clock11 expires={d.expires} />
      <a href={picker + "?orders=1"}>
        <Layers /> My test orders
      </a>
      <a href={picker}>{done ? "Test another product" : "New scenario"}</a>
      <button
        onClick={() => {
          ref.current?.showModal();
          request<Library>("chat/demo/orders")
            .then((v) => limit(v.orders.length >= v.max))
            .catch(() => limit(true));
        }}
      >
        Demo tools
      </button>
      <dialog ref={ref} className="sheet" aria-label="Demo tools">
        <div className="links10">
          <button aria-label="Close tools" onClick={() => ref.current?.close()}>
            <X />
          </button>
          <h2>Reviewer demo</h2>
          <Clock11 expires={d.expires} />
          <small>
            {d.awb} · {title(d.reason)} · {title(d.state)}
          </small>
          <a href={picker}>Choose another product or scenario</a>
          <a href={picker + "?orders=1"}>Select another shipment</a>
          <button disabled={busy || full} onClick={repeat}>
            <RotateCcw />
            Restart scenario with a fresh shipment
          </button>
          {full && (
            <small>
              Check your test orders or start a new demo to continue.
            </small>
          )}
          {["CONTACTED", "REMINDED"].includes(d.state) &&
            d.owner === "BOT" &&
            d.restriction === "Eligible" && (
              <button
                disabled={busy}
                onClick={() => run("tick", { version: d.version })}
              >
                Advance no-response timer
              </button>
            )}
          {error && <p role="alert">{error}</p>}
          <a href="/review" target="_blank" rel="noreferrer">
            Open matching operator workspace ↗
          </a>
          <a
            href={"/review?timeline=" + d.session}
            target="_blank"
            rel="noreferrer"
          >
            {done ? "View completed shipment" : "View shipment"} &amp; inspect
            timeline ↗
          </a>
          <a onClick={confirmFresh} href="/review?fresh=1">
            Start new demo · leave this set
          </a>
          <a href="/">Return home</a>
        </div>
      </dialog>
    </div>
  );
}
