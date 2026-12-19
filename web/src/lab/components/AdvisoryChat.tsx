import { useEffect, useRef, useState } from "react";
import { BellRing, Send, ShieldCheck } from "lucide-react";
import { hhmm, type Advisory, type Lang } from "../model.ts";
import { advisoryMessage, advisoryTitle, quickReplies } from "../supervisor.ts";
import type { ChatLine } from "../useLab.ts";

export function AdvisoryChat({
  chat,
  advisories,
  pending,
  lang,
  setLang,
  onReply,
  onSkip,
}: {
  chat: ChatLine[];
  advisories: Advisory[];
  pending?: Advisory;
  lang: Lang;
  setLang: (l: Lang) => void;
  onReply: (a: Advisory, text: string) => boolean;
  onSkip: (a: Advisory) => void;
}) {
  const [draft, setDraft] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const byId = new Map(advisories.map((a) => [a.id, a]));
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.length, pending?.id]);
  const send = (text: string) => {
    if (!pending || !text.trim()) return;
    if (onReply(pending, text.trim())) setDraft("");
  };
  return (
    <section className="card lab-chat" aria-labelledby="lab-chat-title">
      <header className="lab-chat-head">
        <div>
          <h2 id="lab-chat-title">Supervisor chat</h2>
          <p>Simulated WhatsApp thread with shift supervisor S. Kumar. Advice only.</p>
        </div>
        <div className="lab-seg" role="group" aria-label="Message language">
          <button aria-pressed={lang === "en"} onClick={() => setLang("en")}>English</button>
          <button aria-pressed={lang === "ta"} onClick={() => setLang("ta")} lang="ta">தமிழ்</button>
        </div>
      </header>
      <ol className="lab-chat-list" ref={list} aria-live="polite" aria-relevant="additions">
        {chat.length === 0 && (
          <li className="lab-chat-empty">
            <ShieldCheck size={18} />
            No advisories yet. Run the clock or inject a disruption: UrjaLens will message the supervisor when an action is worth taking.
          </li>
        )}
        {chat.map((c) => {
          const adv = c.advisoryId ? byId.get(c.advisoryId) : undefined;
          if (c.id.startsWith("a-") && adv)
            return (
              <li key={c.id} className="lab-bubble in">
                <span className="lab-bubble-title">
                  <BellRing size={13} /> {advisoryTitle(adv)}
                </span>
                <span lang={lang}>{advisoryMessage(adv, lang)}</span>
                <time>{hhmm(c.at)}</time>
              </li>
            );
          return (
            <li key={c.id} className={`lab-bubble ${c.from === "supervisor" ? "out" : c.from === "system" ? "sys" : "in"}`}>
              <span>{c.text}</span>
              <time>{hhmm(c.at)}</time>
            </li>
          );
        })}
      </ol>
      {pending ? (
        <div className="lab-reply">
          <p className="lab-reply-prompt" role="status">
            Paused at {hhmm(pending.at)}: reply as the supervisor (deadline {hhmm(pending.deadline)}).
          </p>
          <div className="button-row">
            {quickReplies(pending, lang).map((q) => (
              <button key={q.text} onClick={() => send(q.text)} lang={lang}>
                {q.label}
              </button>
            ))}
            <button className="lab-ghost" onClick={() => onSkip(pending)}>
              No reply
            </button>
          </div>
          <form
            className="lab-reply-form"
            onSubmit={(e) => {
              e.preventDefault();
              send(draft);
            }}
          >
            <label className="sr-only" htmlFor="lab-reply-text">
              Type a reply in English or Tamil
            </label>
            <input
              id="lab-reply-text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={lang === "ta" ? "பதில் எழுதவும் (எ.கா. 15 நிமிடம் மட்டும்)" : "Type a reply, e.g. “only 15 minutes”"}
              autoComplete="off"
            />
            <button className="primary icon-button" aria-label="Send reply" disabled={!draft.trim()}>
              <Send size={15} />
            </button>
          </form>
        </div>
      ) : (
        <p className="lab-chat-foot">Replies are parsed by keyword (yes/no/minutes, ஆம்/இல்லை/நிமிடம்). The supervisor's reply is logged 2 min after the advisory.</p>
      )}
    </section>
  );
}
