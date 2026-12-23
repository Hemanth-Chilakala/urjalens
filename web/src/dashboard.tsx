/** The full dashboard. Loaded by main.tsx on every route except /phone. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import { ensureSession, invalidateOnSessionRenewal } from "./api/client";
import "./styles.css";

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  const register = () =>
    void navigator.serviceWorker.register("/sw.js").catch(() => {
      // The app remains usable when a browser disallows persistent storage.
    });
  // This module arrives asynchronously, so the load event may already be over.
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register);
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
    </QueryClientProvider>
  </StrictMode>,
);
