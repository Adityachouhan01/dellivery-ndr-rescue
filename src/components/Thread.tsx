import { useRef, useState, useEffect } from "react";
import { Send, ChevronUp } from "lucide-react";
import { request } from "../services/api.js";
import { refresh } from "../hooks/useData.js";
import type { Chat, Detail, Messages } from "../types/index.js";
import { Rich } from "./Cards.js";
import { date } from "./ui.js";
export function MessagesView({
  data,
  base,
  onChoose,
  customer = false,
}: {
  data: Messages;
  base: string;
  onChoose?: (kind: string) => void;
  customer?: boolean;
}) {
  const [prior, set] = useState<Messages>();
  const [failed, fail] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const list = [...(prior?.items ?? []), ...data.items].filter(
    (x, i, arr) => i === arr.findIndex((y) => y.seq === x.seq),
  );
  const last = list.at(-1)?.seq;
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [last]);
  async function older() {
    try {
      const result = await request<Messages>(base + "?before=" + list[0].seq);
      set({
        items: [...result.items, ...(prior?.items ?? [])],
        more: result.more,
      });
      fail(false);
    } catch {
      fail(true);
    }
  }
  return (
    <div className="messages" ref={ref} aria-live="polite">
      {(prior?.more ?? data.more) && (
        <button onClick={older}>
          <ChevronUp />
          {failed ? "Retry" : "Earlier messages"}
        </button>
      )}
      {!list.length && <p>No messages in this session.</p>}
      {list.map((m) => (
        <div
          key={m.seq}
          className={
            "bubble " + ((m.sender === "customer") === customer ? "mine" : "")
          }
        >
          <b>
            {m.internal
              ? "Private note"
              : m.sender === "system"
                ? "Delivery status"
                : m.sender === "customer"
                  ? customer
                    ? "You"
                    : "Customer"
                  : m.sender === "operator"
                    ? "Operator"
                    : "Delivery assistant"}
          </b>
          <Rich card={m.card} text={m.text} onChoose={onChoose} />
          <small>{date(m.at)}</small>
        </div>
      ))}
    </div>
  );
}
export function Composer({
  data,
  path,
  customer = false,
  locked = false,
}: {
  data: Chat | Detail;
  path: string;
  customer?: boolean;
  locked?: boolean;
}) {
  const [text, set] = useState(""),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const prior = useRef<{
    text: string;
    clientId: string;
    revision: number;
    version: number;
  } | null>(null);
  const current = "row" in data ? data.row : data;
  const [awaited, ack] = useState(-1);
  const disabled = busy || awaited === current.version;
  async function send(value: string) {
    if (busy || !value.trim()) return;
    wait(true);
    fail("");
    const input =
      prior.current?.text === value
        ? prior.current
        : {
            text: value,
            version: current.version,
            revision: current.revision,
            clientId: crypto.randomUUID(),
          };
    prior.current = input;
    try {
      await request(path, {
        ...input,
        ...("session" in data ? { session: data.session } : {}),
      });
      set("");
      prior.current = null;
      ack(input.version);
    } catch (e) {
      fail((e as Error).message);
      if ((e as { status?: number }).status === 409) prior.current = null;
    } finally {
      wait(false);
      refresh();
    }
  }
  return (
    <div className="composer">
      {error && <p role="alert">{error}</p>}
      {customer && (
        <div className="quick">
          {current.state === "CONFIRMING" && !locked && (
            <button disabled={disabled} onClick={() => send("yes")}>
              {current.intent === "rto"
                ? "Confirm return to sender"
                : "Confirm change"}
            </button>
          )}
          {current.state === "CONFIRMING" && !locked && (
            <button disabled={disabled} onClick={() => send("decline change")}>
              Decline change
            </button>
          )}
          {!locked &&
            "controlled" in data &&
            data.controlled &&
            current.state === "CONTACTED" &&
            current.owner === "BOT" && (
              <>
                <button
                  disabled={disabled}
                  onClick={() => send("Reschedule delivery")}
                >
                  Reschedule
                </button>
                <button
                  disabled={disabled}
                  onClick={() => send("human agent please")}
                >
                  Talk to support
                </button>
              </>
            )}
          <button className="stop" disabled={busy} onClick={() => send("STOP")}>
            Stop messages
          </button>
        </div>
      )}
      {!locked && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send(text);
          }}
        >
          <input
            maxLength={800}
            aria-label="Message"
            placeholder={customer ? "Type a message…" : "Reply as operator…"}
            value={text}
            onChange={(e) => set(e.target.value)}
            disabled={disabled}
          />
          <button
            aria-label="Send message"
            className="primary"
            disabled={!text.trim() || disabled}
          >
            <Send />
          </button>
        </form>
      )}
      {disabled && <small role="status">Checking conversation…</small>}
    </div>
  );
}
