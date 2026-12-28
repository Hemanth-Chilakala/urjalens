import { useState, type ReactNode } from "react";
/** Other ways of stating the figures, one click away. The body mounts on open,
 * so its charts measure their real width. */
export function AuditorFold({
  id,
  summary = "For auditors: other ways to state these figures",
  children,
}: {
  id?: string;
  summary?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      id={id}
      className="auditors section-gap"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{summary}</summary>
      {open && <div className="auditors-body">{children}</div>}
    </details>
  );
}
