import { useState, useEffect, useRef } from "react";

import axios from "axios";
import {
  LayoutDashboard,
  Package,
  MessagesSquare,
  TriangleAlert,
  Settings2,
  LogOut,
  ChevronRight,
  ChevronLeft,
  ArrowRight,
  Search,
  Send,
  PackageCheck,
  Clock3,
  Truck,
  Menu,
  CalendarDays,
  Headset,
  ArrowLeft,
} from "lucide-react";
import {
  AreaChart,
  Area,
  ResponsiveContainer,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
} from "recharts";
import { statuses, reasons, type Shipment, type Snapshot } from "../shared.js";
import "./style.css";
const api = axios.create({ baseURL: "/api", timeout: 6000 });
api.interceptors.request.use((c) => {
  c.headers.Authorization = "Bearer " + sessionStorage.token;
  return c;
});
const nav = ["Overview", "Shipments", "Inbox", "Exceptions", "Brand settings"];
const icons = [
  LayoutDashboard,
  Package,
  MessagesSquare,
  TriangleAlert,
  Settings2,
];
const link = (i: number, id = "") =>
  "#/" +
  ["overview", "shipments", "inbox", "exceptions", "settings", "chat"][i] +
  (id ? "/" + id : "");
const time = (at: number) =>
  new Date(at).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
function Logo() {
  return (
    <div className="logo">
      <span>
        <Truck size={23} />
      </span>
      Dellivery
    </div>
  );
}
export default function App() {
  const [hash, H] = useState(location.hash),
    [token, T] = useState(sessionStorage.token),
    [data, D] = useState<Snapshot>(),
    [error, E] = useState(""),
    [menu, M] = useState(false),
    [brand, B] = useState(""),
    [busy, U] = useState(false);
  useEffect(() => {
    window.onhashchange = () => {
      H(location.hash);
      M(false);
      E("");
      window.scrollTo(0, 0);
    };
  }, []);
  function clear() {
    delete sessionStorage.token;
    T("");
    D(undefined);
  }
  useEffect(() => {
    if (!token) return;
    let active = true;
    async function refresh() {
      try {
        const res = await api.get("/demo");
        if (active) {
          D(res.data);
          E((e) => (e.startsWith("Offline") ? "" : e));
        }
      } catch (e) {
        if (active) {
          if (axios.isAxiosError(e) && e.response?.status === 401) clear();
          else E("Offline · retrying automatically");
        }
      }
    }
    refresh();
    const timer = setInterval(refresh, 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [token]);
  async function post(path: string, body: object) {
    U(true);
    E("");
    try {
      await api.post("/demo/" + path, body);
      D((await api.get("/demo")).data);
      return true;
    } catch (e) {
      E(
        (axios.isAxiosError(e) && e.response?.data?.error) ||
          "Could not save. Check the API connection.",
      );
      return false;
    } finally {
      U(false);
    }
  }
  if (!token)
    return (
      <div className="login">
        <form
          className="panel"
          onSubmit={async (e) => {
            e.preventDefault();
            U(true);
            try {
              const res = await api.post("/login", { demo: true });
              sessionStorage.token = res.data.token;
              T(res.data.token);
              E("");
            } catch {
              E("Check the local demo connection.");
            } finally {
              U(false);
            }
          }}
        >
          <Logo />
          <h1>Operations sign in</h1>
          <p>NDR Rescue · Synthetic demo</p>
          <p>
            Explore sample shipments in this browser. Use synthetic details
            only.
          </p>
          <button disabled={busy} className="primary w-full">
            Open workspace <ArrowRight />
          </button>
          <small>Local demo · No external actions</small>
          <p role="alert">{error}</p>
        </form>
      </div>
    );
  if (!data)
    return <div className="login">{error || "Loading shipments…"}</div>;
  const [, page, id] = hash.split("/"),
    i = Math.max(
      0,
      [
        "overview",
        "shipments",
        "inbox",
        "exceptions",
        "settings",
        "chat",
      ].indexOf(page),
    );
  const row = data.rows.find((x) => x.awb === id),
    rows = data.rows.filter((r) => !brand || r.brand === brand);
  const alert = error && (
    <div role="alert" className="warn">
      {error}
    </div>
  );
  const chat = row && (
    <Chat
      key={i + row.awb}
      row={row}
      customer={i === 5}
      label={data.brands[row.brand]}
      busy={busy}
      send={(action, text) => post(row.awb, { action, text })}
    />
  );
  if (i === 5 && row)
    return (
      <div className="phone">
        {alert}
        {chat}
      </div>
    );
  return (
    <>
      <aside className={menu ? "open" : ""}>
        <Logo />
        <small>NDR RESCUE</small>
        {nav.map((n, j) => {
          const Icon = icons[j];
          return (
            <a key={n} className={i === j ? "active" : ""} href={link(j)}>
              <Icon />
              {n}
              {j === 3 && <b>{data.metrics.review}</b>}
            </a>
          );
        })}
        <div className="grow" />
        <button
          onClick={async () => {
            try {
              await api.post("/demo/logout");
            } finally {
              clear();
            }
          }}
        >
          <LogOut />
          Sign out
        </button>
      </aside>
      {menu && (
        <button
          className="shade"
          aria-label="Close navigation"
          onClick={() => M(false)}
        />
      )}
      <main>
        <header>
          <button className="mobile" aria-label="Menu" onClick={() => M(true)}>
            <Menu />
          </button>
          <strong>Operations</strong>
          <ChevronRight />
          {nav[i]}
          <div className="grow" />
          <span className="demo">Synthetic demo</span>
          <b className="avatar">OP</b>
        </header>
        <section key={hash}>
          {alert}
          <div className="flex justify-between items-center gap-3 flex-wrap mb-6">
            <div>
              <h1>{row && i === 1 ? row.awb : nav[i]}</h1>
              <p>
                {
                  [
                    "Track failed deliveries and recovery activity.",
                    "Inspect delivery attempts and follow up.",
                    "Manage customer conversations.",
                    "Conversations waiting for human review.",
                    "Customize the support name shown in customer chat.",
                  ][i]
                }
              </p>
            </div>
            {i < 4 && !row && (
              <select
                aria-label="Brand"
                value={brand}
                onChange={(e) => B(e.target.value)}
              >
                <option value="">All brands</option>
                {Object.keys(data.brands).map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            )}
          </div>
          {id && id !== "filter" && !row ? (
            "Shipment unavailable"
          ) : i === 4 ? (
            Object.entries(data.brands).map(([b, label]) => (
              <form
                key={b + label}
                className="panel setting"
                onSubmit={async (e) => {
                  e.preventDefault();
                  await post("brand", {
                    brand: b,
                    label: new FormData(e.currentTarget).get("label"),
                  });
                }}
              >
                <label>
                  {b}
                  <input
                    aria-label={b}
                    name="label"
                    defaultValue={label}
                    required
                    minLength={2}
                    maxLength={32}
                  />
                </label>
                <button disabled={busy} className="primary">
                  Save
                </button>
                <small>Current · {label}</small>
              </form>
            ))
          ) : i === 2 ? (
            <div className="split">
              <Inbox rows={rows} active={row || rows[0]} />
              {chat ||
                (rows[0] && (
                  <Chat
                    key={rows[0].awb}
                    row={rows[0]}
                    customer={false}
                    label=""
                    busy={busy}
                    send={(action, text) => post(rows[0].awb, { action, text })}
                  />
                ))}
            </div>
          ) : row ? (
            <Details r={row} />
          ) : (
            <>
              {i === 0 && <Analytics rows={rows} />}
              <Queue
                key={brand}
                rows={
                  i === 3
                    ? rows.filter((r) => r.status === "Needs review")
                    : rows
                }
                compact={!i}
              />
            </>
          )}
        </section>
      </main>
    </>
  );
}
function Badge({ r }: { r: Shipment }) {
  return (
    <span className={"badge s" + statuses.indexOf(r.status)}>{r.status}</span>
  );
}
function Analytics({ rows }: { rows: Shipment[] }) {
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  const day = (at: number) =>
    new Date(at).toLocaleDateString("en-GB", {
      timeZone: "Asia/Kolkata",
      day: "numeric",
      month: "short",
    });
  const chart = Array.from(new Set(rows.map((r) => day(r.at))))
    .reverse()
    .map((date) => {
      const cohort = rows.filter((r) => day(r.at) === date);
      return {
        date,
        Shipments: cohort.length,
        Recovered: cohort.filter((r) => r.status === "Recovered").length,
      };
    });
  return (
    <>
      <div className="cards">
        {["Total NDRs", "Recovered", "Awaiting reply", "Needs review"].map(
          (n, j) => {
            const Icon = [Package, PackageCheck, Clock3, TriangleAlert][j],
              value = j ? count(n) : rows.length;
            return (
              <a
                key={n}
                href={
                  link(j === 3 ? 3 : 1) +
                  (j && j !== 3 ? "/filter/" + encodeURIComponent(n) : "")
                }
                className={"panel kpi c" + j}
              >
                <span>
                  <Icon />
                </span>
                {n}
                <h2>{value}</h2>
                <small>
                  {j
                    ? Math.round((100 * value) / rows.length) +
                      (j === 1 ? "% · simulated actions" : "% of all NDRs")
                    : "All demo shipments"}
                </small>
              </a>
            );
          },
        )}
      </div>
      <div className="graphs">
        <div className="panel">
          <div className="flex justify-between items-center flex-wrap gap-2">
            <h3>Recovery trend</h3>
            <small className="flex items-center gap-1">
              <CalendarDays />
              {chart[0]?.date} – {chart.at(-1)?.date}
            </small>
          </div>
          <div className="legend">
            <i />
            Shipments
            <i />
            Recovered
          </div>
          <ResponsiveContainer width="100%" height={188}>
            <AreaChart data={chart} margin={{ right: 16, top: 8 }}>
              <defs>
                <linearGradient id="blue" x1="0" y1="0" x2="0" y2="1">
                  <stop stopColor="#367afe" stopOpacity=".18" />
                  <stop offset="100%" stopColor="#367afe" stopOpacity="0" />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} strokeDasharray="4 4" />
              <XAxis
                dataKey="date"
                tickMargin={10}
                axisLine={false}
                tickLine={false}
              />
              <YAxis width={30} axisLine={false} tickLine={false} />
              <Tooltip />
              {["Shipments", "Recovered"].map((key, j) => (
                <Area
                  key={key}
                  type="monotone"
                  dataKey={key}
                  strokeWidth={2.6}
                  stroke={j ? "#079e90" : "#326cf4"}
                  fill={j ? "#0ba99616" : "url(#blue)"}
                  isAnimationActive={false}
                />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        </div>
        <div className="panel">
          <h3>Failure reasons</h3>
          {reasons
            .map((reason) => ({
              reason,
              n: rows.filter((r) => r.reason === reason).length,
            }))
            .sort((a, b) => b.n - a.n)
            .map(({ reason, n }, j) => (
              <div className="reason" key={reason}>
                {reason}
                <strong className="float-right">{n}</strong>
                <div>
                  <div
                    style={{
                      width: (n * 100) / rows.length + "%",
                      background: [
                        "#316af3",
                        "#0ba99a",
                        "#7698f6",
                        "#efa941",
                        "#8596b3",
                      ][j],
                    }}
                  />
                </div>
              </div>
            ))}
        </div>
      </div>
    </>
  );
}
function Queue({ rows, compact }: { rows: Shipment[]; compact: boolean }) {
  const [q, Q] = useState(""),
    [s, S] = useState(
      (statuses.find(
        (x) => encodeURIComponent(x) === location.hash.split("/")[3],
      ) as string) || "",
    ),
    [reason, R] = useState(""),
    [p, P] = useState(0);
  const list = rows.filter(
    (r) =>
      (!s || r.status === s) &&
      (!reason || r.reason === reason) &&
      [r.name, r.city, r.awb, r.brand]
        .join(" ")
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  const page = Math.min(p, Math.max(0, Math.ceil(list.length / 10) - 1));
  return (
    <div className="panel queue">
      <div className="tools">
        {compact ? (
          <>
            <h3>Recent shipments</h3>
            <a className="blue ml-auto" href={link(1)}>
              View all <ArrowRight />
            </a>
          </>
        ) : (
          <>
            <label className="search">
              <Search />
              <input
                placeholder="Search AWB, customer or city"
                value={q}
                onChange={(e) => {
                  Q(e.target.value);
                  P(0);
                }}
              />
            </label>
            {(
              [
                [statuses, s, S, "All statuses"],
                [reasons, reason, R, "All reasons"],
              ] as const
            ).map(([options, v, set, label]) => (
              <select
                key={String(label)}
                aria-label={String(label)}
                value={String(v)}
                onChange={(e) => {
                  if (typeof set === "function") set(e.target.value);
                  P(0);
                }}
              >
                <option value="">{String(label)}</option>
                {Array.isArray(options) &&
                  options.map((x) => <option key={x}>{x}</option>)}
              </select>
            ))}
          </>
        )}
      </div>
      <div className="overflow-auto">
        <table>
          <thead>
            <tr>
              {[
                "Shipment / AWB",
                "Customer",
                "Failure reason",
                "Status",
                "Attempt · IST",
                "",
              ].map((c) => (
                <th key={c}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.slice(page * 10, page * 10 + (compact ? 5 : 10)).map((r) => (
              <tr key={r.awb} onClick={() => (location.hash = link(1, r.awb))}>
                <td>
                  <a className="blue" href={link(1, r.awb)}>
                    {r.awb}
                  </a>
                  <small>{r.brand}</small>
                </td>
                <td>
                  {r.name}
                  <small>{r.city}</small>
                </td>
                <td>{r.reason}</td>
                <td>
                  <Badge r={r} />
                </td>
                <td>{time(r.at)}</td>
                <td>
                  <ChevronRight />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!list.length && <p className="p-6">No matching shipments</p>}
      {!compact && (
        <div className="tools">
          {list.length} shipments · Page {page + 1}
          <button
            className="ml-auto"
            aria-label="Previous"
            disabled={!page}
            onClick={() => P(page - 1)}
          >
            <ChevronLeft />
          </button>
          <button
            aria-label="Next"
            disabled={(page + 1) * 10 >= list.length}
            onClick={() => P(page + 1)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
    </div>
  );
}

function Details({ r }: { r: Shipment }) {
  return (
    <>
      <a className="blue mb-4" href={link(1)}>
        <ArrowLeft />
        Shipments
      </a>
      <div className="graphs">
        <div className="panel">
          <Badge r={r} />
          <h2>{r.name}</h2>
          <p>
            {r.city} · {r.language} · {r.brand}
          </p>
          <h3>{r.reason}</h3>
          <p>Cash on delivery · ₹{r.amount}</p>
          <a className="primary" href={link(2, r.awb)}>
            Open conversation <ArrowRight />
          </a>
        </div>
        <div className="panel">
          <h3>Event timeline · IST</h3>
          {r.events.map((e, k) => (
            <div className="event" key={k}>
              {e.label}
              <small>{time(e.at)}</small>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
function Inbox({ rows, active }: { rows: Shipment[]; active: Shipment }) {
  const [q, Q] = useState("");
  const list = rows.filter((r) =>
    (r.name + r.awb + r.status).toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <div className="panel inbox">
      <input
        placeholder="Find a conversation"
        value={q}
        onChange={(e) => Q(e.target.value)}
      />
      {!list.length && <p>No conversations found</p>}
      {list.map((r) => (
        <a
          key={r.awb}
          className={active.awb === r.awb ? "chosen" : ""}
          href={link(2, r.awb)}
        >
          <strong>{r.name}</strong>
          <small>
            {r.awb} · {r.status}
          </small>
          <p className="truncate">{r.messages.at(-1)?.text}</p>
        </a>
      ))}
    </div>
  );
}
function Chat({
  row: r,
  customer,
  label,
  busy,
  send,
}: {
  row: Shipment;
  customer: boolean;
  label: string;
  busy: boolean;
  send: (action: string, text?: string) => Promise<boolean>;
}) {
  const [draft, V] = useState(""),
    box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [r.messages.length]);
  const closed = ["Recovered", "Opted out"].includes(r.status);
  return (
    <div className="panel chat">
      <div className="chathead">
        <div>
          {customer && (
            <a href={link(2, r.awb)} aria-label="Back to inbox">
              <ArrowLeft />
            </a>
          )}
          <strong>{customer ? r.brand + " · " + label : r.name}</strong>
          <small>
            {r.awb} · {customer ? "Synthetic demo" : r.language}
          </small>
        </div>
        {!customer && <Badge r={r} />}
      </div>
      {!customer && (
        <div className="tools">
          <a className="blue" href={link(1, r.awb)}>
            Timeline
          </a>
          <a className="blue ml-auto" href={link(5, r.awb)}>
            Customer view <ArrowRight />
          </a>
        </div>
      )}
      <div className="bubbles" ref={box}>
        {r.messages.map((m, k) => (
          <div
            key={k}
            className={(m.sender === "Customer") === customer ? "mine" : ""}
          >
            <small>{m.sender}</small>
            {m.text}
            <small>{time(m.at)} IST</small>
          </div>
        ))}
      </div>
      <div className="tools">
        {closed ? (
          <p>
            {r.status === "Opted out"
              ? "Opted out · messaging blocked"
              : "Conversation closed · simulated recovery"}
          </p>
        ) : !customer && r.status !== "With agent" ? (
          <button
            className="primary"
            disabled={busy}
            onClick={() => send("takeover")}
          >
            <Headset />
            Take over
          </button>
        ) : (
          <form
            className="flex gap-2 w-full"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await send(customer ? "customer" : "agent", draft)) V("");
            }}
          >
            <input
              value={draft}
              onChange={(e) => V(e.target.value)}
              maxLength={800}
              placeholder={
                customer ? "Message · send STOP to opt out" : "Reply as agent"
              }
            />
            <button
              aria-label="Send"
              disabled={!draft.trim() || busy}
              className="primary"
            >
              <Send />
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
