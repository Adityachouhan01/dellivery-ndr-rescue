import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { useData } from "../hooks/useData.js";
import type { Detail, History } from "../types/index.js";
import { request } from "../services/api.js";
import { date, Heading, State, Status, title } from "../components/ui.js";
import { MessagesView } from "../components/Thread.js";

export default function SandboxCase({ id }: { id: string }) {
  const path = "ops/conversations/" + id;
  const detail = useData<Detail>(path);
  const events = useData<History>("ops/shipments/" + id + "/timeline");
  const [busy, set] = useState(false),
    [error, fail] = useState("");
  if (!detail.data || !events.data)
    return <State error={detail.error || events.error} />;
  const { row } = detail.data;
  const verified =
    row.action === "VERIFIED" &&
    row.state === "VERIFIED" &&
    row.evidence === "REATTEMPT_SCHEDULED" &&
    events.data.events.some((e) => e.kind === "TMS_VERIFIED");
  async function preview() {
    set(true);
    try {
      await request(path + "/preview", { version: row.version });
      location.assign("/chat");
    } catch {
      fail("Session unavailable. Return to the controlled runner.");
      set(false);
    }
  }
  return (
    <div className="main" style={{ margin: 0 }}>
      <main style={{ maxWidth: 1100 }}>
        <Heading
          name="Controlled TMS sandbox"
          info="One authorized test shipment · No external messaging"
        >
          <Status v={row.state} />
        </Heading>
        <div className="details">
          <section className="panel">
            <h2>Delivery exception</h2>
            <p>
              {title(row.reason)} · Masked ID {row.awb.slice(-8)}
            </p>
            <div className="pairs">
              <div>
                <span>Owner</span>
                {title(row.owner)}
              </div>
              <div>
                <span>Eligibility</span>
                {row.restriction}
              </div>
              <div>
                <span>Request</span>
                {title(row.action)}
              </div>
            </div>
            {verified ? (
              <div className="result" role="status">
                <ShieldCheck />
                TMS verified · REATTEMPT_SCHEDULED
              </div>
            ) : row.state === "CONTACTED" && row.restriction === "Eligible" ? (
              <button className="primary" disabled={busy} onClick={preview}>
                Customer view
              </button>
            ) : (
              <p>Awaiting independent shipment evidence.</p>
            )}
            {error && <p role="alert">{error}</p>}
            <MessagesView data={detail.data} base={path} />
          </section>
          <section className="panel">
            <h2>Persisted timeline</h2>
            <ol className="timeline">
              {events.data.events.map((e) => (
                <li
                  className={e.kind === "TMS_VERIFIED" ? "good" : ""}
                  key={e.seq}
                >
                  <strong>
                    {e.kind === "TMS_VERIFIED"
                      ? "TMS read-back verified"
                      : title(e.kind)}
                  </strong>
                  <small>{date(e.at)} IST</small>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </main>
    </div>
  );
}
