import { useId, useMemo, useRef } from "react";
import { Maximize2, Smartphone, X } from "lucide-react";
import { qrPath } from "./qr.ts";
import type { LiveLab } from "./useLiveLab.ts";
import "./panel.css";

function QrCode({ text, label }: { text: string; label: string }) {
  const { d, size } = useMemo(() => qrPath(text), [text]);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges" className="live-qr">
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

export function PhonePanel({ live }: { live: LiveLab }) {
  const { link, vote, setVote, voteSeconds, setVoteSeconds, newCode } = live;
  const { status, view } = link;
  const dialog = useRef<HTMLDialogElement>(null);
  const seconds = useId();
  if (!live.enabled) return null;
  const code = view?.code ?? "";
  const url = `${location.origin}/phone/${code}`;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const live_ = status === "open" || status === "reconnecting";

  if (!live_)
    return (
      <aside className="live-panel off" aria-label="Use your phone">
        <h3><Smartphone size={17} aria-hidden="true" /> Use your phone</h3>
        <p role="status">
          {status === "opening"
            ? "Getting a room code…"
            : status === "idle"
              ? "The code went to sleep because nobody joined."
              : status === "lost"
                ? "The phone link was restarted. The lab keeps working on this screen."
                : "Phones cannot join right now. The lab works fully on this screen."}
        </p>
        {status !== "opening" && (
          <button onClick={newCode}>{status === "unavailable" ? "Try again" : "Get a new code"}</button>
        )}
      </aside>
    );

  return (
    <aside className="live-panel" aria-label="Use your phone">
      <button className="live-qr-button" onClick={() => dialog.current?.showModal()} aria-label="Show the QR code large">
        <QrCode text={url} label={`QR code to join room ${code}`} />
        <span aria-hidden="true"><Maximize2 size={12} /> Enlarge</span>
      </button>
      <div className="live-info">
        <h3>Be the shift supervisor</h3>
        <p>Scan with your phone. The warning goes to your hand, and your reply decides the shift.</p>
        <p className="live-code">
          <span>Room</span> <strong>{code}</strong>
          <button type="button" className="live-new-code" onClick={newCode}>New code</button>
        </p>
        <p className="live-presence" role="status">
          <i className={view?.present ? "on" : ""} aria-hidden="true" />
          {status === "reconnecting"
            ? "Reconnecting to phones. The lab keeps working."
            : view?.present
              ? `${view.present} phone${view.present === 1 ? "" : "s"} joined`
              : "No phone yet. You can also reply on this screen."}
        </p>
        {local && <p className="live-local">This address opens on this computer only. Phones need the public address.</p>}
        <div className="live-vote">
          <label>
            <input type="checkbox" checked={vote} onChange={(e) => setVote(e.target.checked)} /> Let the room vote
          </label>
          {vote && (
            <label htmlFor={seconds}>
              for{" "}
              <select id={seconds} value={voteSeconds} onChange={(e) => setVoteSeconds(Number(e.target.value))}>
                {[10, 20, 30].map((s) => <option key={s} value={s}>{s} seconds</option>)}
              </select>
            </label>
          )}
        </div>
      </div>
      <dialog ref={dialog} className="live-dialog" aria-label="Join with your phone" onClick={(e) => e.target === dialog.current && dialog.current.close()}>
        <div>
          <button className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}><X size={18} /></button>
          <QrCode text={url} label={`QR code to join room ${code}`} />
          <p>Scan, or open <b>{location.host}/phone</b></p>
          <strong>{code}</strong>
          <p>{view?.present ?? 0} joined</p>
        </div>
      </dialog>
    </aside>
  );
}

/** Live tally shown above the reply buttons while the room votes. */
export function VoteBoard({ live, labels, seconds }: { live: LiveLab; labels: string[]; seconds: number | null }) {
  const round = live.link.view?.round;
  if (!round || (round.mode !== "vote" && !round.no_votes) || round.decision) return null;
  if (round.no_votes) return <p className="live-board-note" role="status">Nobody voted. The first reply now decides.</p>;
  return (
    <div className="live-board">
      <p>
        <strong>The room is voting</strong>
        <span>{seconds === null ? "The countdown starts when a phone joins." : `${seconds} s left`}</span>
      </p>
      <ul>
        {labels.map((label, i) => {
          const n = round.tally[`r${i}`] ?? 0;
          return (
            <li key={label}>
              <i style={{ width: `${(n / Math.max(1, round.votes)) * 100}%` }} aria-hidden="true" />
              <span>{label}</span>
              <b>{n}</b>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
