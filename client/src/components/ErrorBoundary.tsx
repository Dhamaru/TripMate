import React from "react";
import { Still } from "@/components/page/PageParts";
import { recover } from "@/lib/appUpdate";
import { logCrash } from "@/lib/logger";

type ErrorBoundaryState = { hasError: boolean; recovering?: boolean; error?: Error };

export default class ErrorBoundary extends React.Component<
  React.PropsWithChildren<{}>,
  ErrorBoundaryState
> {
  constructor(props: React.PropsWithChildren<{}>) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, recovering: true, error };
  }

  componentDidCatch(error: any, info: any) {
    logCrash(error, String(info?.componentStack || ""));
    console.error("ErrorBoundary caught error:", error, info);
    // Often an update: a file that's gone, or an old page with new answers.
    void recover().then((reloading) => reloading || this.setState({ recovering: false }));
  }

  render() {
    if (this.state.recovering) {
      return (
        <div className="page">
          <Still label="Getting the latest version" />
        </div>
      );
    }
    if (this.state.hasError) {
      return (
        <div className="page">
          <div className="empty">
            <h1>This page stopped working</h1>
            <p>Reloading gets the latest version. You stay signed in, and your saved maps stay.</p>
            {import.meta.env.DEV && (
              <details className="mb-5 max-h-40 overflow-auto bg-muted p-3 text-sm">
                <summary>Error details</summary>
                <pre>{this.state.error?.stack}</pre>
              </details>
            )}
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => {
                  this.setState({ recovering: true });
                  void recover(true);
                }}
                className="btn btn-main"
              >
                Reload app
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
