import { createRoot } from "react-dom/client";
import { HashRouter, Routes, Route, NavLink } from "react-router-dom";
import FactoryLab from "./pages/FactoryLab";
import EnergyXray from "./pages/EnergyXray";
import Portfolio from "./pages/Portfolio";
import PublicEvidence from "./components/PublicEvidence";
import "./styles.css";
import "./workbench.css";

function Portable() {
  return <HashRouter>
    <header className="portable">
      <strong>UrjaLens</strong>
      <nav aria-label="Offline experiments">
        <NavLink to="/" end>Factory lab</NavLink>
        <NavLink to="/xray">Energy X-Ray</NavLink>
        <NavLink to="/portfolio">Portfolio</NavLink>
        <NavLink to="/evidence">Public evidence</NavLink>
      </nav>
      <span>Offline edition · Local experiments</span>
    </header>
    <main id="main">
      <Routes>
        <Route path="/xray" element={<EnergyXray />} />
        <Route path="/portfolio" element={<Portfolio />} />
        <Route path="/evidence" element={<PublicEvidence />} />
        <Route path="*" element={<FactoryLab />} />
      </Routes>
    </main>
    <footer className="app-footer">The full server edition adds the reference plant, scheduling engine and messaging simulator. Portfolio entries may persist in this browser. Export them before closing.</footer>
  </HashRouter>
}
createRoot(document.getElementById("root")!).render(<Portable/>);
