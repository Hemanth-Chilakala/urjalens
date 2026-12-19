import { lazy, Suspense, useEffect, useState } from "react";
import {
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  ArrowRight,
  ChevronLeft,
  Menu,
  MessageCircle,
  Play,
  X,
} from "lucide-react";
import { fixtureMode, useHealth, usePlant } from "./api/client";
import { Skeleton } from "./components/ui";
import { WhatsApp, type SimulatorIntent } from "./components/WhatsApp";
import "./workbench.css";
const FactoryLab = lazy(() => import("./pages/FactoryLab"));
const EnergyXray = lazy(() => import("./pages/EnergyXray"));
const Portfolio = lazy(() => import("./pages/Portfolio"));
const Advisor = lazy(() => import("./pages/Advisor"));
const Overview = lazy(() => import("./pages/Overview"));
const Heats = lazy(() => import("./pages/Heats"));
const Actions = lazy(() => import("./pages/Actions"));
const Scheduler = lazy(() => import("./pages/Scheduler"));
const Savings = lazy(() => import("./pages/Savings"));
const Carbon = lazy(() => import("./pages/Carbon"));
const Decarbonise = lazy(() => import("./pages/Decarbonise"));
const Impact = lazy(() => import("./pages/Impact"));
const Evidence = lazy(() => import("./pages/Evidence"));
const nav = [
  ["/", "Overview"],
  ["/lab", "Factory lab"],
  ["/xray", "Energy X-Ray"],
  ["/advisor", "Advisor"],
  ["/heats", "Heats"],
  ["/actions", "Actions"],
  ["/scheduler", "Scheduler"],
  ["/savings", "Savings"],
  ["/carbon", "Carbon"],
  ["/decarbonise", "Decarbonise"],
  ["/impact", "Impact"],
  ["/portfolio", "Portfolio"],
  ["/evidence", "Evidence"],
];
const steps = [
  {
    route: "/lab",
    title: "Can you prevent a costly hold?",
    body: "Delay the moulds. Review the warning, respond as the supervisor and compare two outcomes for the same order. Check the quality and delivery limits before counting savings.",
    target: "main",
  },
  {
    route: "/",
    title: "Your plant, at a glance",
    body: "Start with one heat: a 36-minute hold, its energy, its cost and its owner. Then follow the load against the TN time-of-day tariff. Every figure carries its source.",
    target: "overview-load",
  },
  {
    route: "/actions",
    title: "Turn waste into accountable work",
    body: "Each finding has an owner, an energy window and a transparent savings basis. Assign it, inspect the evidence, then close the loop.",
    target: "action-inbox",
  },
  {
    route: "/scheduler",
    title: "A production plan that respects constraints",
    body: "Change heats, mould capacity, demand or solar. The optimiser finds a feasible lower-cost schedule and shows the arithmetic behind the saving.",
    target: "schedule-controls",
  },
  {
    route: "/savings",
    title: "Estimate savings against a fair baseline",
    body: "A production-adjusted regression on the twin separates an actual improvement from a lighter production day. Inspect the uncertainty and the fit criteria.",
    target: "mv-verified",
  },
  {
    route: "/carbon",
    title: "An illustrative emissions worksheet for your buyer",
    body: "Direct and precursor emissions form CBAM embedded carbon. Other upstream inputs and electricity are shown separately. Simulated and unverified.",
    target: "carbon-passport",
  },
  {
    route: "/decarbonise",
    title: "Choose the next investment with evidence",
    body: "Compare solar sizes, self-consumption and financial returns. Fuel switching reports when grid electricity does not cut carbon.",
    target: "solar-planner",
  },
  {
    route: "/xray",
    title: "Start with a meter file",
    body: "Use the example file to review tariff exposure and test a retrofit budget. Your own interval file stays in this browser.",
    target: "main",
  },
  {
    route: "/evidence",
    title: "Audit the product’s claims",
    body: "See what runs on a digital twin, what was tested on real meter data, and which assumptions still need site validation.",
    target: "evidence-real",
  },
];
export default function App() {
  const plant = usePlant();
  const health = useHealth();
  const frozen =
    health.data?.clock.mode === "frozen" ? health.data.clock.at : null;
  // null = closed; otherwise the panel is open with an optional message to send.
  const [chat, setChat] = useState<{ intent?: SimulatorIntent } | null>(null);
  const [menu, setMenu] = useState(false);
  const [clock, setClock] = useState(new Date());
  const [tour, setTour] = useState<number | null>(null);
  const [seen, setSeen] = useState(
    () => localStorage.getItem("urjalens-tour-seen") === "1",
  );
  const location = useLocation();
  const [offline, setOffline] = useState(!navigator.onLine);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    window.addEventListener("offline", update);
    window.addEventListener("online", update);
    return () => {
      window.removeEventListener("offline", update);
      window.removeEventListener("online", update);
    };
  }, []);
  const navigate = useNavigate();
  useEffect(() => {
    const id = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    setMenu(false);
    window.scrollTo(0, 0);
  }, [location.pathname]);
  useEffect(() => {
    const open = (e: Event) =>
      setChat({
        intent: (e as CustomEvent<SimulatorIntent | undefined>).detail,
      });
    window.addEventListener("urjalens:whatsapp", open);
    return () => window.removeEventListener("urjalens:whatsapp", open);
  }, []);
  useEffect(() => {
    if (tour === null) return;
    const step = steps[tour];
    navigate(step.route);
    const id = setTimeout(() => {
      if (step.target !== "main") document.getElementById(step.target)?.classList.add("tour-highlight");
    }, 500);
    return () => {
      clearTimeout(id);
      document
        .querySelectorAll(".tour-highlight")
        .forEach((e) => e.classList.remove("tour-highlight"));
    };
  }, [tour, navigate]);
  const closeTour = () => {
    localStorage.setItem("urjalens-tour-seen", "1");
    setSeen(true);
    setTour(null);
  };
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="topbar-main">
          <NavLink to="/" className="brand" aria-label="UrjaLens home">
            <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
              <circle
                cx="16"
                cy="16"
                r="12"
                fill="none"
                stroke="#3dcd58"
                strokeWidth="2.5"
              />
              <path
                d="M16 2v6M16 24v6M2 16h6M24 16h6"
                stroke="#3dcd58"
                strokeWidth="2"
              />
              <circle cx="16" cy="16" r="5" fill="#3dcd58" />
            </svg>
            <span>UrjaLens</span>
          </NavLink>
          <div className="plant-identity">
            <div className="plant-name-row">
              <strong>{plant.data?.name ?? "Plant intelligence"}</strong>
              <span className="demo-badge">Demo plant · simulated data</span>
            </div>
            <span className="plant-description">
              {plant.data
                ? `${plant.data.city} · ${plant.data.description}`
                : plant.isError
                  ? "Plant profile unavailable"
                  : "Connecting to your plant…"}
            </span>
          </div>
          <div className="topbar-right">
            {fixtureMode && <span className="fixture-badge">Fixture data</span>}
            <time
              className={`live-clock${frozen ? " frozen" : ""}`}
              dateTime={frozen ?? clock.toISOString()}
              title={
                frozen
                  ? "The reference plant is frozen. Local experiments run independently."
                  : undefined
              }
            >
              {frozen ? (
                <span className="clock-label">Demo clock</span>
              ) : (
                <span className="online-dot" />
              )}
              {new Intl.DateTimeFormat("en-IN", {
                timeZone: "Asia/Kolkata",
                day: "2-digit",
                month: "short",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                hour12: false,
              }).format(frozen ? new Date(frozen) : clock)}{" "}
              IST
            </time>
            <button
              className="chat-toggle"
              aria-label="Open WhatsApp panel"
              onClick={() => setChat({})}
            >
              <MessageCircle size={18} />
              <span>WhatsApp</span>
            </button>
            <span className="avatar" aria-label="Signed in as SK">
              SK
            </span>
            <button
              className="mobile-menu icon-button"
              aria-label="Toggle navigation"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              {menu ? <X size={21} /> : <Menu size={21} />}
            </button>
          </div>
        </div>
        <div className={`nav-row ${menu ? "expanded" : ""}`}>
          <nav aria-label="Main navigation">
            {nav.map(([path, name]) => (
              <NavLink key={path} to={path} end={path === "/"}>
                {name}
              </NavLink>
            ))}
          </nav>
          <button className="tour-button" onClick={() => setTour(0)}>
            <Play size={13} />
            {seen ? "Replay guided tour" : "Guided tour"}
            <span>{steps.length} steps</span>
          </button>
        </div>
      </header>
      <main id="main">
        {offline && <div className="offline-ribbon" role="status">
          Offline · Run a local experiment in <NavLink to="/lab">Factory lab</NavLink>, <NavLink to="/xray">Energy X-Ray</NavLink> or <NavLink to="/portfolio">Portfolio</NavLink>. Server data and messaging need a connection.
        </div>}
        <Suspense fallback={<Skeleton />}>
          <Routes>
            <Route path="lab" element={<FactoryLab />} />
            <Route path="xray" element={<EnergyXray />} />
            <Route path="portfolio" element={<Portfolio />} />
            <Route path="advisor" element={<Advisor />} />
            <Route path="/" element={<Overview />} />
            <Route path="heats" element={<Heats />} />
            <Route path="actions" element={<Actions />} />
            <Route path="scheduler" element={<Scheduler />} />
            <Route path="savings" element={<Savings />} />
            <Route path="carbon" element={<Carbon />} />
            <Route path="decarbonise" element={<Decarbonise />} />
            <Route path="impact" element={<Impact />} />
            <Route path="evidence" element={<Evidence />} />
            <Route
              path="*"
              element={
                <div className="empty">
                  <h1>Page not found</h1>
                  <NavLink to="/">Return to Overview</NavLink>
                </div>
              }
            />
          </Routes>
        </Suspense>
        <footer className="app-footer">
          <span>UrjaLens · Energy intelligence, made actionable.</span>
          <span>Transparent models. Traceable savings.</span>
        </footer>
      </main>
      {chat && (
        <WhatsApp intent={chat.intent} onClose={() => setChat(null)} />
      )}{" "}
      {tour !== null && (
        <div
          className="tour-shade"
          role="dialog"
          aria-modal="true"
          aria-label="Guided product tour"
        >
          <div className="tour-callout">
            <div className="tour-top">
              <span>PRODUCT WALKTHROUGH · {tour + 1} OF {steps.length}</span>
              <button
                autoFocus
                onClick={closeTour}
                aria-label="Dismiss guided tour"
              >
                <X size={18} />
              </button>
            </div>
            <h2>{steps[tour].title}</h2>
            <p>{steps[tour].body}</p>
            <div className="tour-dots">
              {steps.map((_, i) => (
                <span key={i} className={i === tour ? "active" : ""} />
              ))}
            </div>
            <div className="button-row">
              <button disabled={tour === 0} onClick={() => setTour(tour - 1)}>
                <ChevronLeft size={14} />
                Back
              </button>
              <button
                className="primary"
                onClick={() => (tour === steps.length - 1 ? closeTour() : setTour(tour + 1))}
              >
                {tour === steps.length - 1 ? "Finish tour" : "Next screen"}
                <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
