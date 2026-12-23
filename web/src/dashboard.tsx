/** The full dashboard. Loaded by main.tsx on every route except /phone. */
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import { ensureSession, invalidateOnSessionRenewal } from "./api/client";
import "./styles.css";

function UpdateNotice() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    let disposed = false;

    const onWaiting = (sw: ServiceWorker | null) => {
      if (disposed || !sw) return;
      setDismissed(false);
      setWaiting(sw);
    };

    const watch = (reg: ServiceWorkerRegistration) => {
      if (reg.waiting && navigator.serviceWorker.controller) onWaiting(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const next = reg.installing;
        if (!next) return;
        next.addEventListener("statechange", () => {
          if (next.state === "installed" && navigator.serviceWorker.controller) {
            onWaiting(reg.waiting ?? next);
          }
        });
      });
    };

    const register = () => {
      navigator.serviceWorker
        .register("/sw.js", { updateViaCache: "none" })
        .then(watch)
        .catch(() => {
          // The app remains usable when a browser disallows persistent storage.
        });
    };
    // This module arrives asynchronously, so the load event may already be over.
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register);

    return () => {
      disposed = true;
      window.removeEventListener("load", register);
    };
  }, []);

  if (!waiting || dismissed) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: "fixed",
        right: "14px",
        bottom: "14px",
        zIndex: 50,
        display: "flex",
        alignItems: "center",
        gap: "10px",
        padding: "8px 12px",
        borderRadius: "10px",
        border: "1px solid #9ab3a2",
        background: "#fff",
        color: "#0b3d2e",
        fontSize: "13px",
        boxShadow: "0 6px 20px -10px rgba(11, 61, 46, 0.45)",
      }}
    >
      <span>New version ready. Reload to use it, also offline.</span>
      <button
        type="button"
        onClick={() => {
          const target = waiting;
          navigator.serviceWorker.addEventListener(
            "controllerchange",
            () => window.location.reload(),
            { once: true },
          );
          target.postMessage({ type: "SKIP_WAITING" });
        }}
        style={{
          minHeight: "30px",
          padding: "4px 10px",
          borderRadius: "6px",
          border: "1px solid #0b3d2e",
          background: "#0b3d2e",
          color: "#fff",
          fontSize: "12px",
          fontWeight: 600,
          cursor: "pointer",
        }}
      >
        Refresh
      </button>
      <button
        type="button"
        aria-label="Dismiss update notice"
        onClick={() => setDismissed(true)}
        style={{
          minHeight: "30px",
          minWidth: "28px",
          padding: "2px 6px",
          border: 0,
          background: "transparent",
          color: "#3f4d45",
          fontSize: "14px",
          cursor: "pointer",
        }}
      >
        ×
      </button>
    </div>
  );
}
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30000, retry: 1, refetchOnWindowFocus: false },
  },
});
// One demo session per tab, opened on load; every request carries its token.
void ensureSession().catch(() => {
  // Requests retry the session themselves and show their own error.
});
invalidateOnSessionRenewal(queryClient);
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
      <UpdateNotice />
    </QueryClientProvider>
  </StrictMode>,
);
