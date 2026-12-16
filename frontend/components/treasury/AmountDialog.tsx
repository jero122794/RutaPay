// frontend/components/treasury/AmountDialog.tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { formatCOP } from "../../lib/formatters";
import Button from "../ui/Button";

interface AmountDialogProps {
  open: boolean;
  title: string;
  hint?: string;
  confirmLabel: string;
  descriptionLabel: string;
  descriptionRequired?: boolean;
  /** Upper bound shown and enforced (e.g. cash available). */
  max?: number;
  tone?: "default" | "danger";
  loading?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: (amount: number, description: string) => void;
}

const AmountDialog = ({
  open,
  title,
  hint,
  confirmLabel,
  descriptionLabel,
  descriptionRequired = false,
  max,
  tone = "default",
  loading = false,
  error,
  onCancel,
  onConfirm
}: AmountDialogProps): JSX.Element | null => {
  const [amountRaw, setAmountRaw] = useState("");
  const [description, setDescription] = useState("");
  const amountRef = useRef<HTMLInputElement>(null);
  // Latest onCancel without re-running the open effect (it would wipe what the user typed).
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    if (!open) return;
    setAmountRaw("");
    setDescription("");
    amountRef.current?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onCancelRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  const amount = Number(amountRaw.replace(/\D/g, ""));
  const overMax = max !== undefined && amount > max;
  const descMissing = descriptionRequired && description.trim().length < 3;
  const invalid = !Number.isFinite(amount) || amount <= 0 || overMax || descMissing;

  return (
    <div className="fixed inset-0 z-[9000] flex items-end justify-center p-4 sm:items-center">
      <div className="rp-fade-in absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onCancel} aria-hidden />
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="rp-amount-title"
        className="rp-dialog-in relative w-full max-w-md rounded-3xl border border-white/10 bg-surface-container-high p-6 shadow-2xl"
        onSubmit={(e) => {
          e.preventDefault();
          if (!invalid) onConfirm(amount, description.trim());
        }}
      >
        <h2 id="rp-amount-title" className="text-lg font-bold text-on-surface">
          {title}
        </h2>
        {hint ? <p className="mt-1 text-sm text-on-surface-variant">{hint}</p> : null}

        <label className="mt-5 block">
          <span className="mb-1.5 block text-xs font-bold uppercase tracking-widest text-on-surface-variant">Monto (COP)</span>
          <input
            ref={amountRef}
            inputMode="numeric"
            value={amountRaw ? Number(amountRaw.replace(/\D/g, "") || 0).toLocaleString("es-CO") : ""}
            onChange={(e) => setAmountRaw(e.target.value.replace(/\D/g, ""))}
            placeholder="0"
            className="w-full rounded-xl border border-white/10 bg-surface-container-lowest p-3 text-2xl font-extrabold tabular-nums text-on-surface outline-none transition-colors hover:border-primary/20 focus:border-primary/50"
          />
          {max !== undefined ? (
            <span className={`mt-1 block text-xs ${overMax ? "text-error" : "text-on-surface-variant"}`}>
              {overMax ? "Supera la caja disponible: " : "Caja disponible: "}
              {formatCOP(Math.max(max, 0))}
            </span>
          ) : null}
        </label>

        <label className="mt-4 block">
          <span className="mb-1.5 block text-xs font-bold uppercase tracking-widest text-on-surface-variant">
            {descriptionLabel}
            {descriptionRequired ? <span className="text-error"> *</span> : null}
          </span>
          <input
            value={description}
            maxLength={300}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-xl border border-white/10 bg-surface-container-lowest p-3 text-sm text-on-surface outline-none transition-colors hover:border-primary/20 focus:border-primary/50"
          />
        </label>

        {error ? <p className="mt-3 text-sm text-error">{error}</p> : null}

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="submit" variant={tone === "danger" ? "danger" : "primary"} disabled={invalid} loading={loading}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </div>
  );
};

export default AmountDialog;
