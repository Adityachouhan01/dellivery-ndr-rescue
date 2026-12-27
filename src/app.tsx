import { ReviewGate } from "./components/ReviewGate.js";
import { publicReview } from "./runtime.js";
import { lazy, Suspense, useState, useEffect } from "react";
import {
  LayoutDashboard,
  Package,
  MessagesSquare,
  TriangleAlert,
  Workflow,
  ChartNoAxesCombined,
  Tags,
  Settings2,
  ChevronRight,
  Menu,
  X,
  RefreshCw,
  LogOut,
  Database,
  PanelLeft,
  Boxes,
} from "lucide-react";
import { useData, refresh } from "./hooks/useData.js";
import { request } from "./services/api.js";
import { State } from "./components/ui.js";
import type { Session, Stats } from "./types/index.js";
import "./workspace.css";
import "./journey.css";
import { Clock11 } from "./pages/Scenarios.js";
import { Welcome, Trial } from "./pages/Welcome.js";
const SandboxCase = lazy(() => import("./pages/SandboxCase.js"));
const dashboard = lazy(() => import("./pages/Dashboard.js"));
const shipments = lazy(() => import("./pages/Shipments.js"));
const inbox = lazy(() => import("./pages/Conversations.js"));
const admin = lazy(() => import("./pages/Admin.js"));
import Customer from "./pages/CustomerChat.js";
const routes = [
  ["", "Overview", LayoutDashboard, dashboard],
  ["shipments", "Shipments", Package, shipments],
  ["inbox", "Conversations", MessagesSquare, inbox],
  ["exceptions", "Exceptions", TriangleAlert, shipments],
  ["automation", "Automation", Workflow, admin],
  ["analytics", "Analytics", ChartNoAxesCombined, dashboard],
  ["brands", "Brands", Tags, admin],
  ["settings", "Settings", Settings2, admin],
] as const;
export function navigation(path: string) {
  if (
    location.pathname.startsWith("/review/") &&
    new URL(path, location.href).pathname.startsWith("/ops")
  ) {
    const url = new URL(path, location.href);
    path = "/review" + url.pathname + url.search;
  }
  history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}
function Logo() {
  return (
    <div className="logo9">
      <span>
        <Boxes size={28} />
      </span>
      <div>
        Dellivery<small>NDR RESCUE</small>
      </div>
    </div>
  );
}
function Login() {
  const [error, set] = useState(""),
    [busy, wait] = useState(false);
  return (
    <main className="auth">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          wait(true);
          try {
            await request("session", {
              code: new FormData(e.currentTarget).get("code"),
            });
            location.replace("/ops");
          } catch {
            set("Access denied. Check the current local code.");
            wait(false);
          }
        }}
      >
        <Logo />
        <h1>Operator sign in</h1>
        <p>
          Use your private workspace code. <a href="/">Other ways to enter</a>
        </p>
        <label>
          Workspace code
          <input
            name="code"
            type="password"
            autoComplete="current-password"
            required
          />
        </label>
        <button className="primary" disabled={busy}>
          Open workspace
        </button>
        <p role="alert">{error}</p>
      </form>
    </main>
  );
}
function Console() {
  const [path, route] = useState(location.pathname),
    [open, show] = useState(false),
    [slim, toggle] = useState(false),
    [expired, expire] = useState(false);
  const session = useData<Session>("ops/session");
  const data = useData<Stats>(
    session.data?.mode === "persistent-fixtures" ? "ops/metrics" : "",
    30000,
  );
  useEffect(() => {
    function navigate() {
      route(location.pathname);
      show(false);
      window.scrollTo(0, 0);
    }
    function logout() {
      expire(true);
    }
    function click(e: MouseEvent) {
      const a = (e.target as Element).closest("a");
      if (
        a &&
        a.origin === location.origin &&
        a.pathname.startsWith("/ops") &&
        !a.target &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey &&
        e.button === 0
      ) {
        e.preventDefault();
        navigation(a.href);
      }
    }
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") show(false);
    }
    window.addEventListener("popstate", navigate);
    window.addEventListener("expired", logout);
    document.addEventListener("click", click);
    document.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("popstate", navigate);
      window.removeEventListener("expired", logout);
      document.removeEventListener("click", click);
      document.removeEventListener("keydown", key);
    };
  }, []);
  if (expired || session.error?.status === 401 || path === "/login")
    return path.startsWith("/review") ? (
      <main className="auth">
        <a href="/review">Start a reviewer session</a>
      </main>
    ) : (
      <Login />
    );
  if (!session.data) return <State error={session.error} />;
  if (session.data.mode === "controlled")
    return (
      <Suspense fallback={<State />}>
        <SandboxCase id={session.data.caseId!} />
      </Suspense>
    );
  const trial = !!session.data.review;
  const [, , page = "", id] = path.replace(/^\/review/, "").split("/");
  const [, label, , Screen] = routes.find((r) => r[0] === page) ?? routes[0];
  return (
    <div className={"shell " + (open ? "open " : "") + (slim ? "slim" : "")}>
      {open && (
        <button
          aria-label="Close navigation"
          className="scrim"
          onClick={() => show(false)}
        />
      )}
      <aside>
        <Logo />
        <nav>
          {routes.map(([p, name, Icon], i) =>
            trial && ["automation", "brands", "settings"].includes(p) ? null : (
              <div key={name}>
                {[0, 4, 6].includes(i) && (
                  <small>
                    {i === 0 ? "Workspace" : i === 4 ? "Insights" : "Manage"}
                  </small>
                )}
                <a
                  href={p ? "/ops/" + p : "/ops"}
                  aria-label={name}
                  title={name}
                  aria-current={name === label ? "page" : undefined}
                >
                  <Icon />
                  <span>{name}</span>
                  {p === "exceptions" && !!data.data?.exceptions && (
                    <b>{data.data.exceptions}</b>
                  )}
                </a>
              </div>
            ),
          )}
        </nav>
        <div className="sidefoot">
          <div className="source">
            <Database />
            <div>
              Local sandbox<small>Persistent · Synthetic</small>
            </div>
          </div>
          <div className="profile">
            <b>AD</b>
            <div>
              {trial ? "Reviewer" : "Staff"}
              <small>
                {session.data.role === "manager"
                  ? "Workspace manager"
                  : "Operator"}
              </small>
            </div>
            <button
              title="Sign out"
              aria-label="Sign out"
              onClick={async () => {
                await request("ops/logout", {});
                location.replace(trial ? "/" : "/login");
              }}
            >
              <LogOut />
            </button>
          </div>
        </div>
      </aside>
      <div className="main">
        <header>
          {trial && (
            <>
              <a href="/" aria-label="Return to home">
                Home
              </a>
              <a href="/review/scenarios" title="Choose a test scenario">
                Scenarios
              </a>
            </>
          )}
          <button
            className="mobile"
            aria-label="Menu"
            onClick={() => show(!open)}
          >
            {open ? <X /> : <Menu />}
          </button>
          <button
            className="desktop"
            aria-label="Toggle sidebar"
            onClick={() => toggle(!slim)}
          >
            <PanelLeft />
          </button>
          <span className="crumb">
            Workspace <ChevronRight />
          </span>
          <strong>{label}</strong>
          <div className="grow" />
          <span className="sync">
            <i />{" "}
            {trial ? (
              <Clock11 expires={session.data.expires} />
            ) : (
              "Local simulation"
            )}
          </span>
          <button
            title="Refresh"
            aria-label="Refresh"
            onClick={() => {
              refresh();
              document
                .querySelector("header button:last-child svg")
                ?.animate(
                  [{ transform: "rotate(0)" }, { transform: "rotate(360deg)" }],
                  500,
                );
            }}
          >
            <RefreshCw />
          </button>
        </header>
        <main>
          <Suspense fallback={<State />}>
            <Screen
              key={path}
              page={page}
              id={id}
              session={session.data}
              overview={data}
            />
          </Suspense>
        </main>
      </div>
    </div>
  );
}
export default function App() {
  const path = location.pathname;
  if (publicReview && (/^\/review(?:\/|$)/.test(path) || path === "/customer"))
    return (
      <ReviewGate>
        <Routes />
      </ReviewGate>
    );
  return <Routes />;
}
function Routes() {
  if (publicReview && !/^\/(review(?:\/.*)?|customer)$/.test(location.pathname))
    return <Welcome />;
  if (location.pathname === "/") return <Welcome />;
  if (
    location.pathname === "/review/scenarios" ||
    location.pathname === "/review" ||
    location.pathname === "/customer"
  )
    return <Trial />;
  return location.pathname === "/chat" ? (
    <Suspense fallback={<State />}>
      <Customer />
    </Suspense>
  ) : (
    <Console />
  );
}
