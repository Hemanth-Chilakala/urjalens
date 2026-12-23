import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import {
  Link,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { PageSkeleton } from "./components/ui";
import { WhatsApp, type SimulatorIntent } from "./components/WhatsApp";
import Overview from "./pages/Overview";
import { GuidedPath } from "./shell/GuidedPath";
import { Header } from "./shell/Header";
import { pageName } from "./shell/nav";
import { PageBoundary } from "./shell/PageBoundary";
import {
  PATH_EVENT,
  readStore,
  SEEN_KEY,
  STEP_KEY,
  storedStep,
  stops,
  writeStore,
} from "./shell/path";
// Shared styles first, so the shell and page styles can refine them.
import "./styles.css";
import "./workbench.css";
import "./shell/shell.css";
const FactoryLab = lazy(() => import("./pages/FactoryLab"));
const EnergyXray = lazy(() => import("./pages/EnergyXray"));
const Portfolio = lazy(() => import("./pages/Portfolio"));
const Advisor = lazy(() => import("./pages/Advisor"));
const Heats = lazy(() => import("./pages/Heats"));
const Actions = lazy(() => import("./pages/Actions"));
const Scheduler = lazy(() => import("./pages/Scheduler"));
const Savings = lazy(() => import("./pages/Savings"));
const Carbon = lazy(() => import("./pages/Carbon"));
const Decarbonise = lazy(() => import("./pages/Decarbonise"));
const Impact = lazy(() => import("./pages/Impact"));
const Evidence = lazy(() => import("./pages/Evidence"));
export default function App() {
  // null = closed; otherwise the panel is open with an optional message to send.
  const [chat, setChat] = useState<{ intent?: SimulatorIntent } | null>(null);
  const [step, setStep] = useState<number | null>(storedStep);
  const [seen, setSeen] = useState(() => readStore(SEEN_KEY) === "1");
  const { pathname } = useLocation();
  const navigate = useNavigate();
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
  useEffect(() => {
    window.scrollTo(0, 0);
    const name = pathname === "/" ? null : pageName(pathname);
    document.title = name
      ? `${name} · UrjaLens`
      : "UrjaLens · Energy copilot for foundries";
  }, [pathname]);
  useEffect(() => {
    const open = (e: Event) =>
      setChat({
        intent: (e as CustomEvent<SimulatorIntent | undefined>).detail,
      });
    window.addEventListener("urjalens:whatsapp", open);
    return () => window.removeEventListener("urjalens:whatsapp", open);
  }, []);
  const go = useCallback(
    (next: number) => {
      setStep(next);
      writeStore(STEP_KEY, String(next));
      navigate(stops[next].route);
    },
    [navigate],
  );
  useEffect(() => {
    const offer = () => {
      if (readStore(SEEN_KEY) !== "1") go(0);
    };
    window.addEventListener(PATH_EVENT, offer);
    return () => window.removeEventListener(PATH_EVENT, offer);
  }, [go]);
  const closePath = () => {
    writeStore(SEEN_KEY, "1");
    writeStore(STEP_KEY, null);
    setSeen(true);
    setStep(null);
  };
  return (
    <div className={`shell${step === null ? "" : " with-path"}`}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Header
        onChat={() => setChat({})}
        onPath={() => go(0)}
        pathSeen={seen}
        stops={stops.length}
      />
      <main id="main" className={pathname === "/" ? "home" : undefined}>
        {offline && (
          <div className="offline-ribbon" role="status">
            You are offline. <Link to="/lab">Factory lab</Link>,{" "}
            <Link to="/xray">Energy X-Ray</Link> and{" "}
            <Link to="/portfolio">Portfolio</Link> still work. The other pages
            need a connection.
          </div>
        )}
        <PageBoundary key={pathname}>
          <Suspense fallback={<PageSkeleton />}>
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
                    <Link className="button" to="/">
                      Go to Overview
                    </Link>
                  </div>
                }
              />
            </Routes>
          </Suspense>
        </PageBoundary>
        <footer className="app-footer">
          <span>
            UrjaLens, a prototype by Hemanth Chilakala. The foundry is
            simulated; no site has installed it yet.
          </span>
          <span>
            <a href="/demo.html">Watch the film</a>
            <a href="https://github.com/Hemanth-Chilakala/urjalens">Source code</a>
          </span>
        </footer>
      </main>
      {step !== null && (
        <GuidedPath step={step} onGo={go} onClose={closePath} />
      )}
      {chat && <WhatsApp intent={chat.intent} onClose={() => setChat(null)} />}
    </div>
  );
}
