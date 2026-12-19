import { useEffect, useId } from "react";
import { AlertTriangle } from "lucide-react";

export interface ConfirmDialogProps {
  title: string;
  message: string;
  warningNote?: string | null;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  title,
  message,
  warningNote,
  confirmLabel,
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  return (
    <div
      className="pf-modal-backdrop pf-no-print"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className="pf-modal-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
      >
        <div className="pf-modal-head">
          <AlertTriangle size={18} className={danger ? "pf-icon-danger" : "pf-icon-warn"} />
          <h3 id={titleId}>{title}</h3>
        </div>
        <p id={descId} className="pf-modal-body">
          {message}
        </p>
        {warningNote && (
          <p className="pf-modal-warning" role="note">
            {warningNote}
          </p>
        )}
        <div className="pf-modal-actions">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className={danger ? "pf-btn-danger-solid" : "primary"}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
