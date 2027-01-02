import { createRoot } from "react-dom/client";
import App from "./App";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { installBrowserErrorLogging, logSafeError } from "./lib/safeErrorLog";
import "./index.css";

installBrowserErrorLogging();

createRoot(document.getElementById("root")!, {
  // The only logging point for caught errors, including errors caught by nested boundaries.
  onCaughtError: (error, info) => logSafeError(error, info.componentStack),
  onUncaughtError: (error, info) => logSafeError(error, info.componentStack),
  onRecoverableError: (error, info) => logSafeError(error, info.componentStack),
}).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>,
);
