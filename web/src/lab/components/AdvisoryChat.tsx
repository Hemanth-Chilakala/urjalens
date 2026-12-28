import { useEffect, useRef, useState } from "react";
import { BellRing, Send, ShieldCheck, Smartphone } from "lucide-react";
import { hhmm, type Advisory, type Lang } from "../model.ts";
import { advisoryMessage, advisoryTitle, quickReplies } from "../supervisor.ts";
import type { silence } from "../outcome.ts";
import type { ChatLine } from "../useLab.ts";
import { useVoteSeconds, type LiveLab } from "../../live/useLiveLab.ts";
import { VoteBoard } from "../../live/PhonePanel.tsx";

export function AdvisoryChat({
  chat,
  advisories,
  pending,
  lang,
  setLang,
  onReply,
  onSkip,
  live,
  quiet,
}: {
  chat: ChatLine[];
  advisories: Advisory[];
  pending?: Advisory;
  lang: Lang;
  setLang: (l: Lang) => void;
  onReply: (a: Advisory, text: string) => boolean;
  onSkip: (a: Advisory) => void;
  live: LiveLab;
  quiet: ReturnType<typeof silence>;
}) {
  const [draft, setDraft] = useState("");
  const seconds = useVoteSeconds(live);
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
  // Only the latest answer to the open warning may offer a button.
  const last = pending ? chat.filter((c) => c.advisoryId === pending.id && c.from !== "system").at(-1) : undefined;
  const offer = last?.offer;
  return (
    <section className="card lab-chat" id="lab-chat" aria-labelledby="lab-chat-title">
      <header className="lab-chat-head">
        <div>
          <h2 id="lab-chat-title">Supervisor chat</h2>
          <p>What the shift supervisor sees. Advice only: no machine is commanded.</p>
        </div>
        <div className="lab-seg" role="group" aria-label="Message language">
          <button aria-pressed={lang === "en"} onClick={() => setLang("en")}>English</button>
          <button aria-pressed={lang === "ta"} onClick={() => setLang("ta")} lang="ta">தமிழ்</button>
          <button aria-pressed={lang === "hi"} onClick={() => setLang("hi")} lang="hi">हिन्दी</button>
        </div>
      </header>
      <ol className="lab-chat-list" ref={list} aria-live="polite" aria-relevant="additions">
        {chat.length === 0 && (
          <li className="lab-chat-empty">
            <ShieldCheck size={18} />
            {quiet
              ? <span><b>Heat {quiet.heat + 1}, {hhmm(quiet.at)}: no message sent.</b> {quiet.quiet === "low_risk" ? "" : `There is a ${Math.round(quiet.risk * 100)}% chance of a long wait for moulds, but `}{quiet.quiet === "low_risk" ? quiet.why[0].toUpperCase() + quiet.why.slice(1) : quiet.why}</span>
              : "No messages yet. UrjaLens writes to the supervisor only when an action is worth taking."}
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
            <li key={c.id} className={`lab-bubble ${c.from === "supervisor" ? "out" : c.from === "system" ? "sys" : "in"}${c.via ? " via" : ""}`}>
              {c.via && <span className="lab-bubble-title"><Smartphone size={13} /> {c.via}</span>}
              <span>{c.text}</span>
              <time>{hhmm(c.at)}</time>
            </li>
          );
        })}
      </ol>
      {pending ? (
        <div className="lab-reply">
          <p className="lab-reply-prompt" role="status">
            Paused at {hhmm(pending.at)}: reply as the supervisor (deadline {hhmm(pending.deadline)}).{" "}
            {pending.kind === "prestart_hold"
              ? `In a real shift, no reply by ${hhmm(pending.deadline)} means start as planned.`
              : "The demo waits for a reply. Continuing without one records no reply and changes nothing."}
          </p>
          <VoteBoard live={live} seconds={seconds} labels={quickReplies(pending, lang).map((q) => q.label)} />
          {live.held === "waiting" && live.slow && <p className="lab-reply-prompt" role="status">Checking the phone link for an earlier answer…</p>}
          {live.held === "unreachable" && (
            <p className="lab-reply-prompt" role="alert">
              The phones are not reachable.{" "}
              <button className="primary" onClick={live.goSolo}>Continue on this screen only</button>
            </p>
          )}
          <div className="button-row" aria-disabled={!!live.held}>
            {offer && (
              <button className="primary" onClick={() => send(offer.text)} lang={lang} disabled={!!live.held}>
                {offer.label}
              </button>
            )}
            {quickReplies(pending, lang).map((q) => (
              <button key={q.text} onClick={() => send(q.text)} lang={lang} disabled={!!live.held}>
                {q.label}
              </button>
            ))}
            <button className="lab-ghost" onClick={() => onSkip(pending)} disabled={!!live.held}>
              Continue without a reply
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
              Type a reply in English, Tamil or Hindi
            </label>
            <input
              id="lab-reply-text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={{ en: "Type a reply, e.g. “only 15 minutes”", ta: "பதில் எழுதவும் (எ.கா. 15 நிமிடம் மட்டும்)", hi: "जवाब लिखें (जैसे: सिर्फ़ 15 मिनट)" }[lang]}
              autoComplete="off"
            />
            <button className="primary icon-button" aria-label="Send reply" disabled={!draft.trim()}>
              <Send size={15} />
            </button>
          </form>
        </div>
      ) : (
        <p className="lab-chat-foot">Replies are read by keyword in English, Tamil and Hindi, and logged 2 min after the warning.</p>
      )}
    </section>
  );
}
