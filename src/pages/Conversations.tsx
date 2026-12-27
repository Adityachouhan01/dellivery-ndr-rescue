import { useState } from "react";
import { ArrowLeft, ExternalLink, UserRoundCheck } from "lucide-react";
import type { Page, Detail, Session } from "../types/index.js";
import {
  State,
  Select,
  Status,
  title,
  states,
  langs,
  closed,
} from "../components/ui.js";
import { MessagesView, Composer } from "../components/Thread.js";
import { ActionPanel } from "../components/ActionPanel.js";
import { Feedback } from "../components/Cards.js";
import { SearchBox, Pager } from "./Shipments.js";
import { useData, refresh } from "../hooks/useData.js";
import { query, request } from "../services/api.js";
function Thread({
  id,
  manager,
  trial,
}: {
  id: string;
  manager: boolean;
  trial?: boolean;
}) {
  const [panel, toggle] = useState(false);
  const path = "ops/conversations/" + id;
  const { data, error } = useData<Detail>(path, 3000);
  const [busy, set] = useState(false),
    [issue, fail] = useState("");
  if (!data) return <State error={error} />;
  const r = data.row,
    eligible =
      r.restriction === "Eligible" &&
      !closed(r.state) &&
      !["PENDING", "UNCERTAIN", "NEW"].includes(r.state);
  async function act(op: string) {
    set(true);
    fail("");
    try {
      await request(path + "/" + op, { version: r.version });
      if (op === "preview") location.assign("/chat");
    } catch (e) {
      fail((e as Error).message);
    } finally {
      refresh();
      set(false);
    }
  }
  return (
    <>
      <Feedback data={r} error={error} />
      <section className="thread">
        <div className="threadtop">
          <a href="/ops/inbox" className="backlist">
            <ArrowLeft /> Inbox
          </a>
          <div>
            <a href={"/ops/shipments/" + id}>{r.awb}</a>
            <small>
              {r.brand} · {title(r.language)} · {title(r.owner)}
            </small>
          </div>
          <div className="grow" />
          <button className="showpanel" onClick={() => toggle(true)}>
            Actions
          </button>
          {trial && (
            <button
              disabled={busy}
              onClick={async () => {
                try {
                  await request(path + "/select", {});
                  window.open("/customer", "_blank", "noopener");
                } catch (e) {
                  fail((e as Error).message);
                }
              }}
            >
              <ExternalLink /> Customer view
            </button>
          )}
          {manager && (
            <button disabled={busy} onClick={() => act("preview")}>
              <ExternalLink /> Customer view
            </button>
          )}
        </div>
        {error && <State error={error} />}{" "}
        {issue && <p role="alert">{issue}</p>}
        <div className="handoff">
          <Status v={r.state} />
          {eligible ? (
            r.owner === "HUMAN" ? (
              r.mine ? (
                <button disabled={busy} onClick={() => act("resume")}>
                  Return to AI
                </button>
              ) : (
                "Another operator owns this case"
              )
            ) : (
              <button
                disabled={busy}
                className="primary"
                onClick={() => act("takeover")}
              >
                <UserRoundCheck /> Take over
              </button>
            )
          ) : (
            <span>
              {r.restriction === "Eligible" ? "Read only" : r.restriction}
            </span>
          )}
        </div>
        <MessagesView base={path} data={data} />
        {r.action === "VERIFIED" && r.evidence && (
          <div className="result">
            Simulator verified · {title(r.evidence)}
            {r.payment === "PREPAID_PENDING" ? " · Payment pending" : ""}
          </div>
        )}
        {eligible && r.mine ? (
          <Composer data={data} path={path + "/reply"} />
        ) : (
          <p className="hint">
            {eligible
              ? "Take ownership to send a local reply."
              : "No operator messages permitted."}
          </p>
        )}
      </section>
      <ActionPanel
        data={data}
        open={panel}
        close={() => toggle(false)}
        canSend={eligible && r.mine}
      />
    </>
  );
}
export default function Conversations({
  id,
  session,
}: {
  id?: string;
  session: Session;
}) {
  const [q, filter] = useState<Record<string, string>>({});
  const { data, error } = useData<Page>(
    "ops/conversations?" + query({ ...q, size: "12" }),
    15000,
  );
  const active =
    id ??
    data?.rows.find((x) => x.restriction === "Eligible" && !closed(x.state))
      ?.id ??
    data?.rows[0]?.id;
  function change(k: string, v: string) {
    filter({ ...q, [k]: v, page: "1" });
  }
  return (
    <div className={"inbox " + (id ? "chosen" : "")}>
      <section className="threads">
        <h2>Conversations</h2>
        <SearchBox value={q.q ?? ""} change={(s) => change("q", s)} />
        <div className="controls">
          {(
            [
              ["state", states],
              ["language", langs],
              ["owner", ["BOT", "HUMAN", "QUEUE"]],
            ] as const
          ).map(([k, v]) => (
            <Select
              key={k}
              label={k + "s"}
              options={v}
              value={q[k] ?? ""}
              change={(x) => change(k, x)}
            />
          ))}
        </div>
        <div className="threadlist">
          {error && <State error={error} />}
          {data ? (
            data.rows.length ? (
              data.rows.map((r) => (
                <a
                  key={r.id}
                  className={r.id === active ? "selected" : ""}
                  href={"/ops/inbox/" + r.id}
                >
                  <strong>{r.awb}</strong>
                  <small>
                    {r.brand} · {title(r.reason)}
                  </small>
                  <Status v={r.state} />
                </a>
              ))
            ) : (
              <State empty />
            )
          ) : (
            !error && <State />
          )}
        </div>
        {data && (
          <Pager data={data} set={(p) => filter({ ...q, page: String(p) })} />
        )}
      </section>
      {active ? (
        <Thread
          key={active}
          id={active}
          trial={session.review}
          manager={session.role === "manager"}
        />
      ) : (
        <State empty />
      )}
    </div>
  );
}
