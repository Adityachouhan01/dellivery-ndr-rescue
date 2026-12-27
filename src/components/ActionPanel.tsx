import { useState } from "react";
import { X, Send, NotebookPen, History as Clock } from "lucide-react";
import { Product, choices } from "./Cards.js";
import { request } from "../services/api.js";
import { refresh, useData } from "../hooks/useData.js";
import type { Detail, History } from "../types/index.js";
import { date, title } from "./ui.js";
import { Context } from "../pages/Shipments.js";
export function ActionPanel({
  data,
  canSend,
  open,
  close,
}: {
  data: Detail;
  canSend: boolean;
  open: boolean;
  close: () => void;
}) {
  const { row: r } = data;
  const [busy, set] = useState(false),
    [error, fail] = useState(""),
    [note, edit] = useState("");
  const events = useData<History>("ops/shipments/" + r.id + "/timeline", 6500);
  const [language, lang] = useState(r.language);
  async function send(choice: string) {
    if (!canSend || busy) return;
    set(true);
    fail("");
    try {
      await request("ops/conversations/" + r.id + "/card", {
        choice,
        clientId: crypto.randomUUID(),
        version: r.version,
        revision: r.revision,
        ...(choice === "note" ? { note } : {}),
      });
      if (choice === "note") edit("");
    } catch (e) {
      fail((e as Error).message);
    } finally {
      set(false);
      refresh();
    }
  }
  return (
    <section className={"panel operate " + (open ? "expanded" : "")}>
      <div className="row">
        <h2>Shipment actions</h2>
        <div className="grow" />
        <button
          className="showpanel"
          onClick={close}
          aria-label="Close actions"
        >
          <X />
        </button>
      </div>
      <Product order={data.order} />
      {error && <p role="alert">{error}</p>}
      {!canSend && (
        <small>Take over an eligible case to send cards or notes.</small>
      )}
      <fieldset disabled={busy || !canSend}>
        <button onClick={() => send("order")}>
          <Send /> Send order information
        </button>
        <h3>Request a change</h3>
        <small>
          Returns the chat to the assistant for customer review and
          confirmation.
        </small>
        {choices.map(([k, t, I]) => (
          <button key={k} onClick={() => send(k)}>
            <I />
            {t}
          </button>
        ))}
        <h3>Approved reply</h3>
        <select
          aria-label="Quick reply language"
          value={language}
          onChange={(e) => lang(e.target.value)}
        >
          {Object.entries({
            en: "English",
            hi: "Hindi",
            hinglish: "Hinglish",
            ta: "Tamil",
          }).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <button onClick={() => send(language)}>Send support greeting</button>
        <h3>Private note</h3>
        <textarea
          aria-label="Private note"
          maxLength={500}
          placeholder="Only operators can see this"
          value={note}
          onChange={(e) => edit(e.target.value)}
        />
        <button disabled={!note.trim()} onClick={() => send("note")}>
          <NotebookPen />
          Save private note
        </button>
      </fieldset>
      <small>No approved payment link available.</small>
      <details>
        <summary>
          <Clock size={16} />
          Shipment timeline
        </summary>
        {events.error && <p>Timeline unavailable</p>}
        <ol className="timeline">
          {events.data?.events.map((x) => (
            <li key={x.seq}>
              {title(x.kind)}
              <small>{date(x.at)}</small>
            </li>
          ))}
        </ol>
        <a href={"/ops/shipments/" + r.id}>Full history</a>
      </details>
      <details>
        <summary>Case details</summary>
        <Context r={r} />
      </details>
    </section>
  );
}
