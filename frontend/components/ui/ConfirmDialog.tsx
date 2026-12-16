// frontend/components/ui/ConfirmDialog.tsx
"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Button from "./Button";

interface ConfirmOptions {
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "default" | "danger";
  /** When set, the dialog shows a text field (e.g. reversal reason) and resolves with its value. */
  reasonLabel?: string;
  reasonRequired?: boolean;
}

export type ConfirmResult = { confirmed: false } | { confirmed: true; reason: string };

type ConfirmFn = (options: ConfirmOptions) => Promise<ConfirmResult>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

interface PendingConfirm extends ConfirmOptions {
  resolve: (result: ConfirmResult) => void;
}

export const ConfirmProvider = ({ children }: { children: ReactNode }): JSX.Element => {
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const [reason, setReason] = useState("");
  const confirmBtnRef = useRef<HTMLButtonElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const confirm = useCallback<ConfirmFn>((options) => {
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    setReason("");
    return new Promise<ConfirmResult>((resolve) => setPending({ ...options, resolve }));
  }, []);

  const close = useCallback(
    (result: ConfirmResult): void => {
      pending?.resolve(result);
      setPending(null);
      returnFocusRef.current?.focus?.();
    },
    [pending]
  );

  useEffect(() => {
    if (!pending) return;
    (pending.reasonLabel ? reasonRef.current : confirmBtnRef.current)?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") close({ confirmed: false });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, close]);

  const reasonMissing = Boolean(pending?.reasonRequired) && reason.trim().length === 0;

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {pending ? (
        <div className="fixed inset-0 z-[9000] flex items-end justify-center p-4 sm:items-center">
          <div
            className="rp-fade-in absolute inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => close({ confirmed: false })}
            aria-hidden
          />
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="rp-confirm-title"
            className="rp-dialog-in relative w-full max-w-md rounded-3xl border border-white/10 bg-surface-container-high p-6 shadow-2xl"
          >
            <div className="flex items-start gap-4">
              <span
                className={[
                  "flex h-10 w-10 shrink-0 items-center justify-center rounded-full",
                  pending.tone === "danger" ? "bg-error/15 text-error" : "bg-primary/15 text-primary"
                ].join(" ")}
              >
                <span className="material-symbols-outlined" aria-hidden>
                  {pending.tone === "danger" ? "warning" : "help"}
                </span>
              </span>
              <div className="min-w-0 flex-1">
                <h2 id="rp-confirm-title" className="text-lg font-bold text-on-surface">
                  {pending.title}
                </h2>
                {pending.description ? (
                  <div className="mt-1 text-sm text-on-surface-variant">{pending.description}</div>
                ) : null}
              </div>
            </div>

            {pending.reasonLabel ? (
              <label className="mt-5 block">
                <span className="mb-1.5 block text-xs font-bold uppercase tracking-widest text-on-surface-variant">
                  {pending.reasonLabel}
                  {pending.reasonRequired ? <span className="text-error"> *</span> : null}
                </span>
                <textarea
                  ref={reasonRef}
                  rows={3}
                  maxLength={300}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full resize-none rounded-xl border border-white/10 bg-surface-container-lowest p-3 text-sm text-on-surface outline-none transition-colors placeholder:text-outline focus:border-primary/50"
                />
              </label>
            ) : null}

            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="ghost" onClick={() => close({ confirmed: false })}>
                {pending.cancelLabel ?? "Cancelar"}
              </Button>
              <Button
                ref={confirmBtnRef}
                variant={pending.tone === "danger" ? "danger" : "primary"}
                disabled={reasonMissing}
                onClick={() => close({ confirmed: true, reason: reason.trim() })}
              >
                {pending.confirmLabel ?? "Confirmar"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </ConfirmContext.Provider>
  );
};

export const useConfirm = (): ConfirmFn => {
  const ctx = useContext(ConfirmContext);
  if (!ctx) {
    throw new Error("useConfirm must be used inside <ConfirmProvider>.");
  }
  return ctx;
};
