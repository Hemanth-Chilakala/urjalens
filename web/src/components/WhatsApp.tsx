import { useModalFocus } from "../lib/useModalFocus";
import { useEffect, useRef, useState } from "react";
import { Send, X, ShieldCheck } from "lucide-react";
import { useMessages, useSimulate } from "../api/client";
import type { BotMessage, Language } from "../api/types";
import { time } from "../lib/format";
import { QueryView, ProvenanceTag } from "./ui";
export const phone = "919876543210";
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
export function WhatsApp({ onClose }: { onClose: () => void }) {
  useModalFocus();
  const q = useMessages(phone);
  const send = useSimulate();
  const [lang, setLang] = useState<Language>("en");
  const [text, setText] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "nearest" });
  }, [q.data]);
  const submit = (value: string, button = false) => {
    if (!value.trim() || send.isPending) return;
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
              <span>Sri Murugan Castings</span>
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
                  <p className="empty">Start with a daily brief below.</p>
                )
              }
            </QueryView>
            {send.isPending && (
              <div className="message out">Preparing your reply…</div>
            )}
            <div ref={bottom} />
          </div>
          <div className="quick-start">
            {[
              "Daily brief",
              "Log heat H7 SG 1.45",
              "Tomorrow’s plan",
              "Help",
            ].map((c) => (
              <button
                key={c}
                disabled={send.isPending}
                onClick={() =>
                  submit(
                    c === "Log heat H7 SG 1.45"
                      ? "H 7 SG 1.45"
                      : c === "Tomorrow’s plan"
                        ? "plan"
                        : c === "Daily brief"
                          ? "brief"
                          : "help",
                  )
                }
              >
                {c}
              </button>
            ))}
          </div>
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
          Messages use the simulator endpoint. No message is sent to a personal
          WhatsApp number.
        </p>
      </aside>
    </div>
  );
}
