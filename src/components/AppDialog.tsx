import React, { useEffect, useState } from "react";
import { X } from "lucide-react";

export interface AppDialogConfig {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm?: () => void | Promise<void>;
}

interface AppDialogProps extends AppDialogConfig {
  closeLabel: string;
  onClose: () => void;
}

export function AppDialog({
  title, message, confirmLabel, cancelLabel, destructive = false, onConfirm, closeLabel, onClose
}: AppDialogProps) {
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [busy, onClose]);

  const handlePrimaryAction = async () => {
    if (!onConfirm) {
      onClose();
      return;
    }
    setBusy(true);
    setActionError("");
    try {
      await onConfirm();
      onClose();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "The action could not be completed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={event => {
      if (event.target === event.currentTarget && !busy) onClose();
    }}>
      <section
        className="folder-action-dialog app-confirm-dialog"
        role={onConfirm ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby="app-dialog-heading"
        aria-describedby="app-dialog-message"
        onKeyDown={event => {
          if (event.key === "Escape" && !busy) {
            event.preventDefault();
            onClose();
          }
        }}
      >
        <header className="folder-action-header">
          <div><h2 id="app-dialog-heading">{title}</h2></div>
          <button type="button" className="icon-button" onClick={onClose} disabled={busy} aria-label={closeLabel}>
            <X size={18}/>
          </button>
        </header>
        <p id="app-dialog-message" className="folder-action-description app-dialog-message">{message}</p>
        {actionError && <p className="app-dialog-error" role="alert">{actionError}</p>}
        <footer className="folder-action-footer">
          {onConfirm && <button type="button" className="quiet-button" onClick={onClose} disabled={busy}>{cancelLabel || closeLabel}</button>}
          <button type="button" autoFocus className={destructive ? "danger-button" : "primary-button"}
            onClick={() => void handlePrimaryAction()} disabled={busy} aria-busy={busy}>{confirmLabel}</button>
        </footer>
      </section>
    </div>
  );
}

export default AppDialog;
