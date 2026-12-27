import { useState } from "react";
import { Database, ShieldCheck, Save } from "lucide-react";
import type { Brand, Health, Session, Evidence } from "../types/index.js";
import {
  State,
  Heading,
  Select,
  title,
  date,
  langs,
  Status,
} from "../components/ui.js";
import { useData, refresh } from "../hooks/useData.js";
import { request } from "../services/api.js";
function BrandForm({ brand, manager }: { brand: Brand; manager: boolean }) {
  const [draft, set] = useState(brand),
    [result, report] = useState(""),
    [busy, wait] = useState(false);
  return (
    <form
      className="panel brandform"
      onSubmit={async (e) => {
        e.preventDefault();
        wait(true);
        const { label, ...body } = draft;
        try {
          await request(
            "ops/brands/" + encodeURIComponent(label),
            body,
            undefined,
            "PATCH",
          );
          set({ ...draft, version: draft.version + 1 });
          report("Policy saved.");
          refresh();
        } catch (e) {
          report((e as Error).message);
          refresh();
        } finally {
          wait(false);
        }
      }}
    >
      <h2>{brand.label} support policy</h2>
      {draft.version < brand.version && (
        <button
          type="button"
          onClick={() => {
            set(brand);
            report("Reloaded current settings.");
          }}
        >
          Reload current policy
        </button>
      )}
      <fieldset disabled={busy || !manager}>
        <label>
          Support name
          <input
            required
            minLength={2}
            maxLength={45}
            value={draft.supportName}
            onChange={(e) => set({ ...draft, supportName: e.target.value })}
          />
        </label>
        <label>
          Communication tone
          <Select
            all={false}
            label="Tone"
            value={draft.tone}
            options={["friendly", "neutral", "formal"]}
            change={(v) => set({ ...draft, tone: v as Brand["tone"] })}
          />
        </label>
        {(["languages", "actions"] as const).map((k) => (
          <fieldset key={k}>
            <legend>
              {k === "actions" ? "Allowed actions" : "Supported languages"}
            </legend>
            <div className="checks">
              {(k === "languages"
                ? langs
                : ["reattempt", "address", "prepaid", "rto"]
              ).map((v) => (
                <label key={v}>
                  <input
                    type="checkbox"
                    checked={(draft[k] as string[]).includes(v)}
                    onChange={(e) =>
                      set({
                        ...draft,
                        [k]: e.target.checked
                          ? [...draft[k], v]
                          : draft[k].filter((x) => x !== v),
                      })
                    }
                  />
                  {title(v)}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        <p>
          Policy changes apply to subsequent agent turns. STOP, privacy checks
          and confirmation are always required.
        </p>
        <button
          className="primary"
          disabled={!draft.languages.length || !manager}
        >
          <Save /> Save policy
        </button>
      </fieldset>
      <div role="status">{result}</div>
    </form>
  );
}
function Brands({ manager }: { manager: boolean }) {
  const { data, error } = useData<Brand[]>("ops/brands");
  const [which, select] = useState("boAt");
  const brand = data?.find((x) => x.label === which) ?? data?.[0];
  return (
    <>
      <Heading
        name="Brand settings"
        info="Manage support identity and agent permissions."
      >
        {brand && (
          <Select
            label="Brand"
            options={data!.map((x) => x.label)}
            value={brand.label}
            change={select}
            all={false}
          />
        )}
      </Heading>
      {error && <State error={error} />}
      {brand ? (
        <BrandForm key={brand.label} brand={brand} manager={manager} />
      ) : (
        !error && <State empty={!!data} />
      )}
    </>
  );
}
function Archive() {
  const { data, error } = useData<Evidence[]>("ops/evidence");
  return (
    <section className="panel">
      <h2>
        <ShieldCheck /> Verified sandbox history
      </h2>
      <p>
        Read-only · Atlas · Phase 8 direct tenant. Excluded from local metrics.
      </p>
      {!data || !data.length ? (
        <State error={error} empty={!!data} />
      ) : (
        data.map((a, i) => (
          <details key={i}>
            <summary>
              {title(a.kind)} · {a.evidence} · {date(a.verifiedAt)}
            </summary>
            <p>
              {a.attempts} attempt(s) ·{" "}
              {a.events
                .map((e) => title(e.kind) + " " + date(e.at))
                .join(" → ")}
            </p>
          </details>
        ))
      )}
    </section>
  );
}
function Automation({ session }: { session: Session }) {
  const { data: d, error } = useData<Health>("ops/automation", 30000);
  const [show, set] = useState(false);
  return (
    <>
      <Heading
        name="Automation"
        info="Read-only diagnostics · Local synthetic workload"
      />
      {error && <State error={error} />}
      {d ? (
        <>
          <section className="panel">
            <h2>
              <Database /> Integration health
            </h2>
            <div className="facts">
              {Object.entries({
                MongoDB: "Ready",
                TMS: "Local simulator",
                LLM: "Deterministic mock",
                Polling: "Disabled",
                "External messaging": "Disabled",
                Reconciliation: d.unresolved + " unresolved",
                "Last sync": d.lastSync ? date(d.lastSync) : "No recorded sync",
                "Last failure": d.failedSync
                  ? date(d.failedSync)
                  : "None recorded",
                "TMS budget":
                  d.used == null ? "Not connected" : d.used + " / 25",
                Cooldown: d.cooldown ? date(d.cooldown) : "None recorded",
              }).map(([k, v]) => (
                <div key={k}>
                  <small>{k}</small>
                  <strong>{v}</strong>
                </div>
              ))}
            </div>
          </section>
          <section className="panel tablepanel">
            <h2>Persistent jobs</h2>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Job</th>
                    <th>Status</th>
                    <th>Count</th>
                    <th>Retries</th>
                  </tr>
                </thead>
                <tbody>
                  {d.jobs.map((j) => (
                    <tr key={j.kind + j.state}>
                      <td>{title(j.kind)}</td>
                      <td>
                        <Status v={j.state} />
                      </td>
                      <td>{j.n}</td>
                      <td>{j.retries}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : (
        !error && <State />
      )}
      {session.archive &&
        session.role === "manager" &&
        (show ? (
          <Archive />
        ) : (
          <button onClick={() => set(true)}>
            View verified sandbox history
          </button>
        ))}
    </>
  );
}
export default function Admin({
  page,
  session,
}: {
  page: string;
  session: Session;
}) {
  if (page === "brands") return <Brands manager={session.role === "manager"} />;
  if (page === "automation")
    return session.role === "manager" ? (
      <Automation session={session} />
    ) : (
      <Heading
        name="Automation"
        info="Diagnostics are available to workspace managers only."
      />
    );
  return (
    <>
      <Heading name="Settings" info="Session and workspace boundaries" />
      <section className="panel">
        <h2>Operator access</h2>
        <div className="pairs">
          {Object.entries({
            Role: title(session.role),
            Source: session.review
              ? "Synthetic reviewer orders"
              : "Persistent local MongoDB · Synthetic fixtures",
            "Time zone": "India Standard Time",
            "Customer portal": "Scoped preview via Conversations",
            "Simulation PINs": "110001, 560001, 600001, 400001",
            "External effects": "Disabled",
            "Session duration": session.review ? "Up to 30 minutes" : "8 hours",
          }).map(([k, v]) => (
            <div key={k}>
              <span>{k}</span>
              <strong>{v}</strong>
            </div>
          ))}
        </div>
        <a className="primary" href="/ops/brands">
          Brand settings
        </a>
      </section>
    </>
  );
}
