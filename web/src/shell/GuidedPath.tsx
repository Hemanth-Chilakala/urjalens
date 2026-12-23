import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { stops } from "./path";
/** Docked strip under the page. It takes its own row (sticky, not an
 * overlay), so the last line of every page can still be scrolled clear. */
export function GuidedPath({
  step,
  onGo,
  onClose,
}: {
  step: number;
  onGo: (step: number) => void;
  onClose: () => void;
}) {
  const { pathname } = useLocation();
  const stop = stops[step];
  const here = pathname.replace(/\/+$/, "") === stop.route;
  const last = step === stops.length - 1;
  useEffect(() => {
    if (!here) return;
    let el: Element | null = null;
    let tries = 0;
    const id = setInterval(() => {
      el = document.querySelector(stop.target);
      if (el || ++tries > 40) clearInterval(id);
      if (!el) return;
      el.classList.add("path-target");
      if (stop.unfold)
        document.querySelector(stop.unfold)?.setAttribute("open", "");
      // Bring the target up only when the visitor has not scrolled already.
      if (window.scrollY < 5 && el.getBoundingClientRect().top > innerHeight * 0.6)
        el.scrollIntoView({ block: "start" });
    }, 250);
    return () => {
      clearInterval(id);
      el?.classList.remove("path-target");
    };
  }, [here, stop]);
  return (
    <aside className="guided-path" aria-label="Guided path">
      <ol className="path-dots" aria-hidden="true">
        {stops.map((s, i) => (
          <li key={s.route} className={i === step ? "now" : i < step ? "done" : ""} />
        ))}
      </ol>
      <div className="path-text" aria-live="polite">
        <strong>
          <span>
            Stop {step + 1} of {stops.length}
          </span>{" "}
          {stop.title}
        </strong>
        <p>{stop.look}</p>
      </div>
      <div className="path-buttons">
        {step > 0 && (
          <button
            className="path-back icon-button"
            aria-label="Previous stop"
            onClick={() => onGo(step - 1)}
          >
            <ArrowLeft size={16} />
          </button>
        )}
        {!here ? (
          <button className="path-next" onClick={() => onGo(step)}>
            Go to {stop.page}
            <ArrowRight size={15} />
          </button>
        ) : (
          <button
            className="path-next"
            onClick={() => (last ? onClose() : onGo(step + 1))}
          >
            {last ? "Finish" : "Next"}
            {last ? <Check size={15} /> : <ArrowRight size={15} />}
          </button>
        )}
        <button
          className="path-close icon-button"
          aria-label="Close guided path"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
    </aside>
  );
}
