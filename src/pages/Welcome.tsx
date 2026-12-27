import { Opening } from "../components/ReviewGate.js";
import { checkReady } from "../services/readiness.js";
import { publicReview } from "../runtime.js";
import { useEffect, useState } from "react";
import {
  Boxes,
  ArrowUpRight,
  ArrowRight,
  ShieldCheck,
  Headphones,
  Monitor,
  LockKeyhole,
  PackageCheck,
  MapPin,
} from "lucide-react";
import { request } from "../services/api.js";
import { Scenarios, confirmFresh } from "./Scenarios.js";
import CustomerChat from "./CustomerChat.js";
export function Wordmark() {
  return (
    <a className="mark" href="/">
      <span>
        <Boxes />
      </span>
      Dellivery<em>NDR Rescue</em>
    </a>
  );
}
export function Welcome() {
  useEffect(() => {
    if (!publicReview) return;
    // One user-initiated landing check, no keep-alive polling.
    void checkReady(AbortSignal.timeout(35000)).catch(() => false);
  }, []);
  return (
    <div className="welcome">
      <nav>
        <Wordmark />
        {!publicReview && (
          <a className="sign" href="/login">
            <LockKeyhole size={15} /> Operator sign in{" "}
            <ArrowUpRight size={16} />
          </a>
        )}
      </nav>
      <main>
        <section className="intro">
          <div>
            <p className="overline">
              <span /> Delivery assistance
            </p>
            <h1>
              Missed a delivery?
              <br />
              <strong>Let’s get it moving.</strong>
            </h1>
            <p>
              Check your parcel, choose a better time or correct your address in
              one conversation.
            </p>
            <div className="entryRow">
              <a className="start" href="/customer">
                Get delivery help <ArrowRight />
              </a>
              <a className="startPick" href="/review/scenarios">
                Choose a test scenario →
              </a>
            </div>
            <small>
              <ShieldCheck size={16} /> Try it with a sample order. No real
              shipment changes.
            </small>
          </div>
          <div className="routeArt" aria-hidden="true">
            <svg viewBox="0 0 520 385" fill="none">
              <defs>
                <linearGradient id="box" x2="1" y2="1">
                  <stop stopColor="#569dff" />
                  <stop offset="1" stopColor="#2464df" />
                </linearGradient>
                <pattern
                  id="dots"
                  width="18"
                  height="18"
                  patternUnits="userSpaceOnUse"
                >
                  <circle cx="2" cy="2" r="1.6" fill="#bcd6ee" />
                </pattern>
              </defs>
              <circle cx="267" cy="194" r="185" fill="#e3edff" />
              <circle cx="267" cy="194" r="169" fill="url(#dots)" />
              <path
                d="M42 166C-5 272 172 336 380 300S524 159 415 178 208 133 259 61 443 44 456 95"
                stroke="#4383ee"
                strokeWidth="4"
                strokeDasharray="7 10"
                strokeLinecap="round"
              />
              <ellipse cx="261" cy="314" rx="135" ry="22" fill="#c1d6fa" />
              <path d="m134 140 128 52v132l-128-55Z" fill="url(#box)" />
              <path d="m262 192 123-54v132l-123 54Z" fill="#1648ac" />
              <path d="m134 140 123-53 128 51-123 54Z" fill="#79baff" />
              <path d="m180 120 34-14 129 51v51l-34 14v-50Z" fill="#ffd174" />
              <path d="m309 172 34-15v51l-34 14Z" fill="#ffad37" />
              <path d="m158 191 69 29v46l-69-29Z" fill="white" />
              <path
                d="m169 210 47 19m-47-8 34 14"
                stroke="#86a4d0"
                strokeWidth="5"
                strokeLinecap="round"
              />
              <path
                d="M412 105c0-49 77-49 77 0q0 24-39 61-38-37-38-61"
                fill="#0c9486"
              />
              <circle cx="450" cy="104" r="14" fill="white" />
            </svg>
            <span className="tag first">
              <MapPin /> Delivery attempted
            </span>
            <span className="tag last">
              <PackageCheck /> New slot selected
            </span>
          </div>
        </section>
        <div className="pathways">
          <a href="/review">
            <Monitor />
            <div>
              <b>Explore the reviewer demo</b>
              <p>Take over a case and see the customer’s replies.</p>
            </div>
            <ArrowUpRight />
          </a>
          {!publicReview && (
            <a href="/login">
              <Headphones />
              <div>
                <b>Operator workspace</b>
                <p>Manage delivery exceptions with your team.</p>
              </div>
              <ArrowUpRight />
            </a>
          )}
        </div>
        <footer>
          {publicReview ? "Synthetic review" : "Local demo"} · No payment or
          external messaging{" "}
          <a onClick={confirmFresh} href="/review?fresh=1">
            Start a new demo
          </a>
        </footer>
      </main>
    </div>
  );
}
export function Trial() {
  const picker = location.pathname === "/review/scenarios";
  const customer = location.pathname === "/customer" || picker;
  const [state, set] = useState("opening");
  useEffect(() => {
    let mounted = true;
    const fresh = new URLSearchParams(location.search).get("fresh") === "1";
    if (fresh) history.replaceState(null, "", location.pathname);
    const start = () =>
      request<{ id: string }>("start", {
        view: customer ? "customer" : "operator",
        fresh,
      });
    let known = !publicReview;
    try {
      known ||= sessionStorage.getItem("review-opened") === "yes";
    } catch {
      /* Cookies still authorize the request. */
    }
    (customer && !fresh && known
      ? request<{ session: string }>("chat")
          .then((r) => ({ id: r.session }))
          .catch((e) => {
            if (e.status === 401) return start();
            throw e;
          })
      : start()
    )
      .then(({ id }) => {
        if (!mounted) return;
        if (publicReview) {
          try {
            sessionStorage.setItem("review-opened", "yes");
          } catch {
            /* Storage is optional. */
          }
        }
        if (picker) {
          set("ready");
          return;
        }
        if (customer) {
          history.replaceState(null, "", "/customer");
          set("ready");
        } else
          location.replace(
            (new URLSearchParams(location.search).get("timeline") === id
              ? "/review/ops/shipments/"
              : "/review/ops/inbox/") + id,
          );
      })
      .catch((e) => set(e.message));
    return () => {
      mounted = false;
    };
  }, [customer]);
  if (state === "ready")
    return picker ? <Scenarios /> : <CustomerChat standalone />;
  return <Opening prepare problem={state === "opening" ? undefined : state} />;
}
