import { Component, type ErrorInfo, type ReactNode } from "react";
import { logSafeError } from "../lib/safeErrorLog";

type Props = { children: ReactNode };
type State = { failed: boolean };

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    logSafeError(error, info?.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="mx-auto flex min-h-screen w-full max-w-[430px] flex-1 items-center justify-center px-4 py-16">
        <div className="text-center">
          <h1 className="mt-2 text-4xl font-black text-gold-gradient">Something went wrong</h1>
          <p className="mt-3 text-sm text-white/70">PLU-Lumina couldn't display this page. Reloading the page or going back home should help.</p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-[#F0C040]/30 px-5 text-xs font-bold tracking-widest text-[#F0C040] uppercase"
            >
              Reload
            </button>
            <a
              href={import.meta.env.BASE_URL}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-[#F0C040]/30 px-5 text-xs font-bold tracking-widest text-[#F0C040] uppercase"
            >
              Back home
            </a>
          </div>
        </div>
      </div>
    );
  }
}
