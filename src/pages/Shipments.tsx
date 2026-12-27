import { useState, useEffect } from "react";
import {
  Search,
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  MessagesSquare,
} from "lucide-react";
import { Table } from "../components/Table.js";
import { useData } from "../hooks/useData.js";
import {
  Heading,
  Status,
  State,
  Select,
  states,
  langs,
  title,
  reasons,
  date,
} from "../components/ui.js";
import type { Brand, Case, Detail, Page, History } from "../types/index.js";
import { query } from "../services/api.js";
export function Pager({ data, set }: { data: Page; set: (p: number) => void }) {
  return (
    <div className="pager">
      <span>
        {data.total ? (data.page - 1) * data.size + 1 : 0}–
        {Math.min(data.total, data.page * data.size)} of {data.total}
      </span>
      <button
        aria-label="Previous page"
        disabled={data.page <= 1}
        onClick={() => set(data.page - 1)}
      >
        <ChevronLeft />
      </button>
      <button
        aria-label="Next page"
        disabled={data.page * data.size >= data.total}
        onClick={() => set(data.page + 1)}
      >
        <ChevronRight />
      </button>
    </div>
  );
}
export function SearchBox({
  value,
  change,
}: {
  value: string;
  change: (q: string) => void;
}) {
  const [draft, set] = useState(value);
  useEffect(() => set(value), [value]);
  useEffect(() => {
    if (draft === value) return;
    const t = setTimeout(() => change(draft), 300);
    return () => clearTimeout(t);
  }, [draft, value, change]);
  return (
    <label className="search">
      <Search />
      <input
        type="search"
        aria-label="Search AWB"
        placeholder="Search AWB"
        value={draft}
        maxLength={32}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
}
import { Product } from "../components/Cards.js";
export function Context({ r }: { r: Case }) {
  return (
    <section className="panel">
      <h2>Shipment details</h2>
      <div className="pairs">
        {Object.entries({
          AWB: r.awb,
          Brand: r.brand,
          Reason: title(r.reason),
          Language: title(r.language),
          Shipment: title(r.status),
          Payment: title(r.payment),
          Attempt: "#" + r.attempt + " · " + date(r.at),
          Owner: title(r.owner),
          Conversation: title(r.state),
          Contact: r.restriction,
          Proposal:
            r.state === "CONFIRMING"
              ? title(r.intent) + " · v" + r.revision
              : "—",
          Action: r.kind ? title(r.kind) + " · " + title(r.action) : "None",
          "Simulator evidence": title(r.evidence),
        }).map(([k, v]) => (
          <div key={k}>
            <span>{k}</span>
            <strong>{v}</strong>
          </div>
        ))}
      </div>
    </section>
  );
}
function Details({ id }: { id: string }) {
  const { data, error } = useData<Detail>("ops/shipments/" + id, 15000);
  const [cursors, page] = useState([0]);
  const history = useData<History>(
    "ops/shipments/" + id + "/timeline?after=" + cursors.at(-1),
    15000,
  );
  if (!data) return <State error={error} />;
  const r = data.row;
  return (
    <>
      <a className="back" href="/ops/shipments">
        <ArrowLeft /> Shipments
      </a>
      <Heading name={r.awb} info={r.brand + " · " + title(r.reason)}>
        <Status v={r.state} />
        <a className="primary" href={"/ops/inbox/" + id}>
          <MessagesSquare /> Open conversation
        </a>
      </Heading>
      {error && <State error={error} />}
      <div className="details">
        <div>
          <section className="panel">
            <Product order={data.order} />
          </section>
          <Context r={r} />
        </div>
        <section className="panel">
          <h2>Event timeline</h2>
          <p>Recorded events · India Standard Time</p>
          {history.error && <State error={history.error} />}
          {history.data ? (
            <>
              <ol className="timeline">
                {history.data.events.map((e) => (
                  <li
                    className={e.kind === "TMS_VERIFIED" ? "good" : ""}
                    key={e.seq}
                  >
                    <strong>
                      {e.kind === "TMS_VERIFIED"
                        ? "Simulator update verified"
                        : e.kind === "CREATED"
                          ? "NDR received"
                          : title(e.kind)}
                    </strong>
                    <small>{date(e.at)}</small>
                  </li>
                ))}
              </ol>
              <div className="pager">
                <button
                  disabled={cursors.length === 1}
                  onClick={() => page(cursors.slice(0, -1))}
                >
                  Earlier
                </button>
                <button
                  disabled={!history.data.more}
                  onClick={() =>
                    page([...cursors, history.data!.events.at(-1)!.seq])
                  }
                >
                  Later
                </button>
              </div>
            </>
          ) : (
            !history.error && <State />
          )}
        </section>
      </div>
    </>
  );
}
export default function Shipments({ page, id }: { page: string; id?: string }) {
  const exceptions = page === "exceptions";
  const [filters, set] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      [...new URLSearchParams(location.search)].filter(([k]) =>
        [
          "from",
          "to",
          "brand",
          "page",
          "owner",
          "reason",
          "language",
          "state",
          "status",
          "action",
          "restriction",
          "exception",
        ].includes(k),
      ),
    ),
  );
  const [more, expand] = useState(!!filters.from);
  const { data, error } = useData<Page>(
    id ? "" : "ops/" + page + "?" + query(filters),
    20000,
  );
  const brands = useData<Brand[]>("ops/brands");
  if (id) return <Details id={id} />;
  function change(k: string, v: string) {
    const next = { ...filters, [k]: v, page: k === "page" ? v : "1" };
    set(next);
    history.replaceState(
      null,
      "",
      location.pathname + "?" + query({ ...next, q: "" }),
    );
  }
  const select = (k: string, label: string, options: readonly string[]) => (
    <Select
      options={options}
      value={filters[k] ?? ""}
      label={label}
      change={(v) => change(k, v)}
    />
  );
  return (
    <>
      <Heading
        name={exceptions ? "Exceptions" : "Shipments"}
        info={
          exceptions
            ? "Review restrictions and unresolved cases. Suppressed threads stay read-only."
            : "Search and inspect individual delivery attempts."
        }
      />
      <section className="panel tablepanel">
        <div className="tools">
          <SearchBox value={filters.q ?? ""} change={(v) => change("q", v)} />
          {select("brand", "Brands", brands.data?.map((b) => b.label) ?? [])}
          {select("reason", "Reasons", reasons)}
          {select("state", "States", states)}
          <button onClick={() => expand(!more)} aria-expanded={more}>
            <SlidersHorizontal /> Filters
          </button>
          <button
            onClick={() => {
              set({});
              history.replaceState(null, "", location.pathname);
            }}
          >
            Reset
          </button>
        </div>
        {more && (
          <div className="tools">
            {exceptions &&
              select("exception", "Exceptions", [
                "Reconciliation",
                "Failed action",
                "Eligibility unknown",
                "Suppressed",
                "No response",
                "Check address or PIN",
                "Human review",
              ])}
            {select("language", "Languages", langs)}
            {select("owner", "Owners", ["BOT", "HUMAN", "QUEUE"])}
            {select("restriction", "Restrictions", [
              "Eligible",
              "Hold",
              "Suppressed",
            ])}
            {select("status", "Shipments", [
              "NDR",
              "REATTEMPT_SCHEDULED",
              "RTO_CONFIRMED",
            ])}
            {select("action", "Actions", [
              "NONE",
              "RESERVED",
              "DISPATCHING",
              "VERIFIED",
              "REJECTED",
              "UNCERTAIN",
              "REVIEW",
              "CANCELED",
            ])}
            {["from", "to"].map((k) => (
              <label key={k}>
                {title(k)}{" "}
                <input
                  type="date"
                  value={filters[k] ?? ""}
                  onChange={(e) => change(k, e.target.value)}
                />
              </label>
            ))}
          </div>
        )}
        {error && <State error={error} />}
        {data ? (
          <>
            <Table rows={data.rows} exceptions={exceptions} />
            <Pager data={data} set={(v) => change("page", String(v))} />
          </>
        ) : (
          !error && <State />
        )}
      </section>
      {exceptions && (
        <p>
          See <a href="/ops/automation">Automation</a> for integration failures
          and job status. Uncertain writes require reconciliation. No manual
          retry is available.
        </p>
      )}
    </>
  );
}
