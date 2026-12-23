import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { Menu, MessageCircle, Play, X } from "lucide-react";
import { fixtureMode, useHealth, usePlant } from "../api/client";
import { dateTime } from "../lib/format";
import { groupOf, groups } from "./nav";
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      <circle cx="16" cy="16" r="12" fill="none" stroke="#7fdcab" strokeWidth="2.5" />
      <path d="M16 2v6M16 24v6M2 16h6M24 16h6" stroke="#7fdcab" strokeWidth="2" />
      <circle cx="16" cy="16" r="5" fill="#ffb340" />
    </svg>
  );
}
/** Only the live clock re-renders each second, not the whole app. */
function PlantClock() {
  const health = useHealth();
  const clock = health.data?.clock;
  const frozen = clock?.mode === "frozen" ? clock.at : null;
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    if (frozen) return;
    const id = setInterval(() => setNow(new Date().toISOString()), 10_000);
    return () => clearInterval(id);
  }, [frozen]);
  if (!clock) return null;
  return (
    <time
      dateTime={frozen ?? now}
      title={
        frozen
          ? "The demo plant is paused at this moment. Factory lab runs on its own clock."
          : undefined
      }
    >
      {frozen ? "Paused at " : ""}
      {dateTime(frozen ?? now)} IST
    </time>
  );
}
export function Header({
  onChat,
  onPath,
  pathSeen,
  stops,
}: {
  onChat: () => void;
  onPath: () => void;
  pathSeen: boolean;
  stops: number;
}) {
  const { pathname } = useLocation();
  const plant = usePlant();
  const [menu, setMenu] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => setMenu(false), [pathname]);
  const current = groupOf(pathname);
  const path = (
    <button
      className="path-button"
      onClick={() => {
        setMenu(false);
        onPath();
      }}
    >
      <Play size={13} />
      {pathSeen ? "Replay guided path" : "Guided path"}
      <span>{stops} stops</span>
    </button>
  );
  return (
    <header
      className={`topbar${pathname === "/" ? " home" : ""}`}
      onKeyDown={(e) => {
        if (!menu || e.key !== "Escape") return;
        setMenu(false);
        menuButton.current?.focus();
      }}
    >
      <div className="topbar-main">
        <Link to="/" className="brand" aria-label="UrjaLens home">
          <BrandMark />
          <span>UrjaLens</span>
        </Link>
        <nav className="main-nav" aria-label="Main navigation">
          {groups.map((g) => (
            <Link
              key={g.label}
              to={g.links[0][0]}
              className={g === current ? "active" : undefined}
              aria-current={
                g !== current
                  ? undefined
                  : g.links.length === 1
                    ? "page"
                    : "true"
              }
            >
              {g.label}
            </Link>
          ))}
        </nav>
        <div className="topbar-right">
          {fixtureMode && <span className="fixture-badge">Fixture data</span>}
          {path}
          <button
            className="chat-toggle"
            aria-label="Open WhatsApp panel"
            onClick={onChat}
          >
            <MessageCircle size={18} />
            <span>WhatsApp</span>
          </button>
          <button
            ref={menuButton}
            className="mobile-menu icon-button"
            aria-label="Toggle navigation"
            aria-expanded={menu}
            aria-controls="mobile-nav"
            onClick={() => setMenu(!menu)}
          >
            {menu ? <X size={21} /> : <Menu size={21} />}
          </button>
        </div>
      </div>
      {menu && (
        <nav
          id="mobile-nav"
          className="mobile-nav"
          aria-label="All pages"
        >
          {groups.map((g) => (
            <div key={g.label}>
              {g.links.length > 1 && <p>{g.label}</p>}
              {g.links.map(([to, label]) => (
                <NavLink
                  key={to}
                  to={to}
                  end
                  className={({ isActive }) =>
                    `${isActive ? "active" : ""}${g.links.length === 1 ? " lone" : ""}`
                  }
                >
                  {label}
                </NavLink>
              ))}
            </div>
          ))}
          {path}
        </nav>
      )}
      <div className="context-row">
        {current && current.links.length > 1 && (
          <nav className="sub-nav" aria-label={`${current.label} pages`}>
            {current.links.map(([to, label]) => (
              <NavLink key={to} to={to} end>
                {label}
              </NavLink>
            ))}
          </nav>
        )}
        <div className="plant-context">
          <strong>{plant.data?.name ?? "Sri Murugan Castings"}</strong>
          <span className="demo-badge">Demo plant · simulated data</span>
          <PlantClock />
        </div>
      </div>
    </header>
  );
}
