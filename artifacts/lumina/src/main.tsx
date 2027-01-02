import { createRoot } from "react-dom/client";
import App from "./App";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { logSafeError } from "./lib/safeErrorLog";
import "./index.css";

createRoot(document.getElementById("root")!, {
  // AppErrorBoundary already logs a sanitized summary for caught errors.
  onCaughtError: () => {},
  onUncaughtError: (error, info) => logSafeError(error, info.componentStack),
  onRecoverableError: (error, info) => logSafeError(error, info.componentStack),
}).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>,
);
