// frontend/components/ui/Toast.tsx
"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

type ToastTone = "success" | "error" | "info";

interface ToastItem {
  id: number;
  tone: ToastTone;
  title: string;
  description?: string;
}

interface ToastApi {
  success: (title: string, description?: string) => void;
  error: (title: string, description?: string) => void;
  info: (title: string, description?: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const toneStyles: Record<ToastTone, { ring: string; icon: string; symbol: string }> = {
  success: { ring: "border-primary/30", icon: "bg-primary/15 text-primary", symbol: "check_circle" },
  error: { ring: "border-error/40", icon: "bg-error/15 text-error", symbol: "error" },
  info: { ring: "border-secondary/30", icon: "bg-secondary/15 text-secondary", symbol: "info" }
};

export const ToastProvider = ({ children }: { children: ReactNode }): JSX.Element => {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number): void => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (tone: ToastTone, title: string, description?: string): void => {
      const id = nextId.current++;
      setItems((prev) => [...prev.slice(-3), { id, tone, title, description }]);
      // Errors stay longer: they usually need to be read.
      window.setTimeout(() => dismiss(id), tone === "error" ? 7000 : 4000);
    },
    [dismiss]
  );

  const api = useMemo<ToastApi>(
    () => ({
      success: (t, d) => push("success", t, d),
      error: (t, d) => push("error", t, d),
      info: (t, d) => push("info", t, d)
    }),
    [push]
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-20 z-[10000] flex flex-col items-center gap-2 px-4 md:bottom-6 md:right-6 md:left-auto md:items-end"
      >
        {items.map((t) => {
          const style = toneStyles[t.tone];
          return (
            <div
              key={t.id}
              role={t.tone === "error" ? "alert" : "status"}
              className={`rp-toast-in pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl border ${style.ring} bg-surface-container-high/95 p-4 shadow-2xl backdrop-blur`}
            >
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${style.icon}`}>
                <span className="material-symbols-outlined text-[20px]" aria-hidden>
                  {style.symbol}
                </span>
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-on-surface">{t.title}</p>
                {t.description ? <p className="mt-0.5 text-xs text-on-surface-variant">{t.description}</p> : null}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                aria-label="Cerrar notificación"
                className="-m-1 rounded-lg p-1 text-on-surface-variant transition-colors hover:bg-white/5 hover:text-on-surface"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden>
                  close
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
};

export const useToast = (): ToastApi => {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used inside <ToastProvider>.");
  }
  return ctx;
};
