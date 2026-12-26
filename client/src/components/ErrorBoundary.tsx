import React from "react";
import { logCrash } from "@/lib/logger";

type ErrorBoundaryState = { hasError: boolean; error?: Error };

export default class ErrorBoundary extends React.Component<
  React.PropsWithChildren<{}>,
  ErrorBoundaryState
> {
  constructor(props: React.PropsWithChildren<{}>) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: any, info: any) {
    logCrash(error, String(info?.componentStack || ""));
    console.error("ErrorBoundary caught error:", error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="page">
          <div className="empty">
            <h1>This page stopped working</h1>
            <p>Try again. If it keeps happening, go back to the start.</p>
            {import.meta.env.DEV && (
              <details className="mb-5 max-h-40 overflow-auto bg-muted p-3 text-sm">
                <summary>Error details</summary>
                <pre>{this.state.error?.stack}</pre>
              </details>
            )}
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() =>
                  // A page file that failed to load stays failed until the page is opened again.
                  /import|preload|chunk/i.test(this.state.error?.message ?? "")
                    ? window.location.reload()
                    : this.setState({ hasError: false, error: undefined })
                }
                className="btn btn-main"
              >
                Try again
              </button>
              <a href="/" className="btn">
                Go to the start
              </a>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
