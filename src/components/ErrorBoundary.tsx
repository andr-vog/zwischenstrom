import { Component, type ErrorInfo, type ReactNode } from 'react';
import { clearTripSession } from '../lib/tripSession';

interface State {
  error: Error | null;
}

/**
 * Last line of defence: a rendering error (e.g. an unexpected API response shape) shows a
 * recovery screen instead of a blank PWA.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(
      JSON.stringify({ event: 'render_error', error: error.message, stack: info.componentStack }),
    );
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div
        role="alert"
        className="flex h-full w-full items-center justify-center bg-app p-6 text-slate-100"
      >
        <div className="max-w-sm space-y-4 text-center">
          <h1 className="text-lg font-bold">Da ist etwas schiefgelaufen</h1>
          <p className="text-sm text-slate-400">
            Die Ansicht konnte nicht angezeigt werden. Deine gespeicherten Orte und Einstellungen
            sind nicht betroffen.
          </p>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-11 rounded-xl bg-brand-fill px-4 font-bold text-on-brand-fill"
            >
              Neu laden
            </button>
            <button
              type="button"
              onClick={() => {
                clearTripSession();
                window.location.reload();
              }}
              className="min-h-11 rounded-xl border border-white/15 px-4 font-semibold"
            >
              Aktuelle Route verwerfen und neu laden
            </button>
          </div>
        </div>
      </div>
    );
  }
}
