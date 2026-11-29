import { useModalFocus } from "../lib/useModalFocus";
import { useEffect, useRef, useState } from "react";
import { Send, X, ShieldCheck } from "lucide-react";
import { useMessages, useSessionId, useSimulate } from "../api/client";
import type { BotMessage, Language } from "../api/types";
import { time } from "../lib/format";
import { QueryView, ProvenanceTag } from "./ui";
/** A message to send as soon as the simulator opens. */
export interface SimulatorIntent {
  button_id?: string;
  text?: string;
}
/** Open the simulator panel, optionally sending one message (D9 plan handoff). */
export function openSimulator(intent?: SimulatorIntent) {
  window.dispatchEvent(
    new CustomEvent<SimulatorIntent | undefined>("urjalens:whatsapp", {
      detail: intent,
    }),
  );
}
const autoBriefKey = (phone: string) => `urjalens-auto-brief:${phone}`;
/** Button label, text sent (R2-D16: kg format, "next day" wording). */
const quickReplies: [string, string][] = [
  ["Daily brief", "brief"],
  ["Log heat H 7 SG 1450", "H 7 SG 1450"],
  ["Next day plan", "plan"],
  ["Help", "help"],
];
function Markup({ text }: { text: string }) {
  return (
    <>
      {text
        .split(/(\*[^*]+\*)/g)
        .map((s, i) =>
          s.startsWith("*") ? <strong key={i}>{s.slice(1, -1)}</strong> : s,
        )}
    </>
  );
}
export function WhatsApp({
  onClose,
  intent,
}: {
  onClose: () => void;
  intent?: SimulatorIntent;
}) {
  useModalFocus();
  // The simulator phone is this tab's server-issued demo session id.
  const phone = useSessionId();
  const q = useMessages(phone);
  const send = useSimulate();
  const [lang, setLang] = useState<Language>("en");
  const [text, setText] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "nearest" });
  }, [q.data]);
  // On open: send the requested message (e.g. `plan:<id>`), or, for an empty
  // history opened for the first time in this session, one daily brief so the
  // phone is never blank.
  useEffect(() => {
    if (started.current || !phone) return;
    const mark = () => {
      try {
        localStorage.setItem(autoBriefKey(phone), "1");
      } catch {
        // Ignore: the ref still prevents a repeat in this panel.
      }
    };
    if (intent?.button_id || intent?.text) {
      started.current = true;
      mark();
      send.mutate({ phone, lang, ...intent });
      return;
    }
    if (!q.data) return;
    started.current = true;
    let done = false;
    try {
      done = localStorage.getItem(autoBriefKey(phone)) === "1";
    } catch {
      done = false;
    }
    if (!q.data.messages.length && !done) {
      mark();
      send.mutate({ phone, lang, text: "brief" });
    }
  }, [intent, q.data, phone, lang, send]);
  const submit = (value: string, button = false) => {
    if (!value.trim() || send.isPending || !phone) return;
    send.mutate({
      phone,
      lang,
      ...(button ? { button_id: value } : { text: value }),
    });
    setText("");
  };
  const message = (m: BotMessage) => (
    <div className={`message ${m.direction}`} key={m.id}>
      <div className="message-text">
        <Markup text={m.text} />
      </div>
      <span className="message-time">
        {time(m.ts)}
        {m.direction === "in" ? " · Sent" : ""}
      </span>
      {m.buttons && (
        <div className="reply-buttons">
          {m.buttons.slice(0, 3).map((b) => (
            <button
              key={b.id}
              disabled={send.isPending}
              onClick={() => submit(b.id, true)}
            >
              {b.title}
            </button>
          ))}
        </div>
      )}
      {m.list && (
        <details>
          <summary>{m.list.title}</summary>
          {m.list.rows.map((r) => (
            <button
              key={r.id}
              className="list-reply"
              onClick={() => submit(r.id, true)}
              disabled={send.isPending}
            >
              {r.title}
              {r.description && <small>{r.description}</small>}
            </button>
          ))}
        </details>
      )}
      {m.voice_note && (
        <audio aria-label="Voice summary" controls src={m.voice_note.url} />
      )}
    </div>
  );
  return (
    <div
      className="whatsapp-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        className="whatsapp-panel"
        role="dialog"
        aria-modal="true"
        aria-label="UrjaLens WhatsApp assistant"
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
        }}
      >
        <div className="panel-title">
          <div>
            <h2>On the shop floor</h2>
            <p>The same bot, without leaving your dashboard.</p>
          </div>
          <button
            autoFocus
            className="icon-button"
            onClick={onClose}
            aria-label="Close WhatsApp panel"
          >
            <X size={20} />
          </button>
        </div>
        <div className="phone">
          <div className="phone-top">
            <div className="bot-avatar">
              <ShieldCheck size={23} />
            </div>
            <div>
              <strong>UrjaLens Bot</strong>
              <span>Sri Murugan Castings · simulator</span>
            </div>
            <span className="online-dot" />
          </div>
          <div className="language-picker">
            <label htmlFor="bot-language">Conversation language</label>
            <select
              id="bot-language"
              value={lang}
              onChange={(e) => setLang(e.target.value as Language)}
            >
              <option value="ta">தமிழ்</option>
              <option value="en">English</option>
              <option value="hi">हिन्दी</option>
              <option value="kn">ಕನ್ನಡ</option>
              <option value="te">తెలుగు</option>
            </select>
          </div>
          <div className="conversation">
            <div className="chat-date">
              Today · <ProvenanceTag value="simulated" />
            </div>
            <QueryView query={q}>
              {(d) =>
                d.messages.length ? (
                  d.messages.map(message)
                ) : (
                  !send.isPending && (
                    <p className="empty">Start with a daily brief below.</p>
                  )
                )
              }
            </QueryView>
            {send.isPending && (
              <div className="message out">Preparing your reply…</div>
            )}
            <div ref={bottom} />
          </div>
          <div className="quick-start">
            {quickReplies.map(([label, sends]) => (
              <button
                key={label}
                disabled={send.isPending || !phone}
                onClick={() => submit(sends)}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="preview-note">
            A heat logged here is a demo preview: only this session’s bot sees
            it. It is not written to the plant log, so the Heats page and
            other visitors see no change.
          </p>
          {send.isError && (
            <p className="inline-error" role="alert">
              Message not sent. {send.error.message}
            </p>
          )}
          <form
            className="chat-compose"
            onSubmit={(e) => {
              e.preventDefault();
              submit(text);
            }}
          >
            <label className="sr-only" htmlFor="bot-message">
              Message to UrjaLens bot
            </label>
            <input
              id="bot-message"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Message your energy assistant"
            />
            <button
              className="primary icon-button"
              disabled={!text.trim() || send.isPending}
              aria-label="Send message"
            >
              <Send size={18} />
            </button>
          </form>
        </div>
        <p className="panel-footnote">
          Simulator only. Its phone is this tab’s demo session
          {phone ? ` (${phone})` : ""}, so other visitors do not see these
          messages. Nothing is sent to a real WhatsApp number.
        </p>
      </aside>
    </div>
  );
}
