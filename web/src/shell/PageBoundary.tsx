import { Component, type ReactNode } from "react";
/** Keeps the header and menu alive when one page cannot load or crashes.
 * Usual cause: the site was updated while this tab stayed open, or the
 * connection dropped before the page file arrived. Give it `key={pathname}`
 * so that opening another page clears the message. */
export class PageBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="empty" role="alert">
        <h1>This page did not load</h1>
        <p>
          {navigator.onLine
            ? "The site may have been updated while this tab was open. Reload to get the latest version."
            : "You are offline and this page is not saved on this device yet. Reload when you are connected."}
        </p>
        <button className="primary" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
