// frontend/components/treasury/CashBookPanel.tsx
"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../lib/api";
import { getApiErrorMessage } from "../../lib/api-error";
import { getBogotaTodayKey } from "../../lib/bogota";
import { formatCOP } from "../../lib/formatters";
import Button from "../ui/Button";
import { useConfirm } from "../ui/ConfirmDialog";
import { useToast } from "../ui/Toast";
import AmountDialog from "./AmountDialog";
import { cashKindMeta, type CashMovementKind } from "./cash-labels";

interface CashMovement {
  id: string;
  kind: CashMovementKind;
  amount: number;
  businessDate: string;
  occurredAt: string;
  description: string | null;
  loanId: string | null;
  clientName: string | null;
  createdByName: string | null;
  runningBalance: number;
  correctable: boolean;
  correctedById: string | null;
  correctsId: string | null;
}

interface CashBook {
  routeId: string;
  routeName: string;
  currentBalance: number;
  from: string;
  to: string;
  openingBalance: number;
  closingBalance: number;
  totalsByKind: Record<string, number>;
  movements: CashMovement[];
  pendingRebuildItems: number;
}

interface CashBookPanelProps {
  routeId: string;
  canRegisterExpense: boolean;
  /** Admin: credit, hand-over and corrections. */
  isAdmin: boolean;
}

type DialogKind = "EXPENSE" | "WITHDRAWAL" | "CREDIT" | null;

const addDays = (ymd: string, days: number): string => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
};

const ymdToEs = (ymd: string): string => {
  const [y, m, d] = ymd.split("-");
  return `${d}/${m}/${y}`;
};

export const cashBookQueryKey = (routeId: string): [string, string] => ["cash-book", routeId];

const CashBookPanel = ({ routeId, canRegisterExpense, isAdmin }: CashBookPanelProps): JSX.Element => {
  const today = getBogotaTodayKey();
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const queryClient = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();

  const bookQuery = useQuery({
    queryKey: [...cashBookQueryKey(routeId), from, to],
    queryFn: async (): Promise<CashBook> =>
      (await api.get<{ data: CashBook }>(`/treasury/routes/${routeId}/cash-book`, { params: { from, to } })).data.data
  });

  const refresh = async (): Promise<void> => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: cashBookQueryKey(routeId) }),
      queryClient.invalidateQueries({ queryKey: ["route-summary"] }),
      queryClient.invalidateQueries({ queryKey: ["routes-treasury"] }),
      queryClient.invalidateQueries({ queryKey: ["treasury-liquidation"] }),
      queryClient.invalidateQueries({ queryKey: ["treasury-liquidation-review-me"] })
    ]);
  };

  const movementMutation = useMutation({
    mutationFn: async ({ kind, amount, description }: { kind: Exclude<DialogKind, null>; amount: number; description: string }) => {
      if (kind === "CREDIT") {
        await api.post("/treasury/credit", { routeId, amount, reference: description || undefined });
      } else {
        await api.post(`/treasury/routes/${routeId}/${kind === "EXPENSE" ? "expenses" : "withdrawals"}`, {
          amount,
          description: description || undefined
        });
      }
      return kind;
    },
    onSuccess: async (kind) => {
      setDialog(null);
      toast.success(kind === "EXPENSE" ? "Gasto registrado" : kind === "WITHDRAWAL" ? "Entrega registrada" : "Caja acreditada");
      await refresh();
    }
  });

  const correctMutation = useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      await api.post(`/treasury/cash-movements/${id}/correct`, { reason });
    },
    onSuccess: async () => {
      toast.success("Movimiento corregido");
      await refresh();
    },
    onError: (error) => toast.error("No se pudo corregir", getApiErrorMessage(error))
  });

  const book = bookQuery.data;
  const balance = book?.currentBalance ?? 0;
  const totalIn = book ? book.movements.filter((m) => m.amount > 0).reduce((a, m) => a + m.amount, 0) : 0;
  const totalOut = book ? book.movements.filter((m) => m.amount < 0).reduce((a, m) => a + m.amount, 0) : 0;

  const dialogProps =
    dialog === "EXPENSE"
      ? {
          title: "Registrar gasto de ruta",
          hint: "Sale de la caja de la ruta (gasolina, viáticos, etc.).",
          confirmLabel: "Registrar gasto",
          descriptionLabel: "Concepto",
          descriptionRequired: true,
          max: balance,
          tone: "danger" as const
        }
      : dialog === "WITHDRAWAL"
        ? {
            title: "Registrar entrega al administrador",
            hint: "Efectivo que el encargado entrega y sale de la caja de la ruta.",
            confirmLabel: "Registrar entrega",
            descriptionLabel: "Referencia (opcional)",
            max: balance,
            tone: "danger" as const
          }
        : {
            title: "Acreditar caja de la ruta",
            hint: "Efectivo que el administrador entrega a la ruta para prestar.",
            confirmLabel: "Acreditar",
            descriptionLabel: "Referencia (opcional)"
          };

  return (
    <section id="libro-caja" className="scroll-mt-24 rounded-[2rem] border border-outline-variant/5 bg-surface-container-low p-6 md:p-8">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <div className="flex items-center gap-3">
            <span className="material-symbols-outlined text-primary" aria-hidden>
              menu_book
            </span>
            <h3 className="font-headline text-xl font-bold text-on-surface">Libro de caja</h3>
          </div>
          <p className="mt-1 text-sm text-on-surface-variant">
            Saldo actual:{" "}
            <span className={`font-extrabold tabular-nums ${balance < 0 ? "text-error" : "text-primary"}`}>
              {formatCOP(balance)}
            </span>
            <span className="text-xs"> · las transferencias van a la cuenta del negocio y no aparecen aquí</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canRegisterExpense ? (
            <Button variant="secondary" size="sm" onClick={() => setDialog("EXPENSE")} leftIcon={<span className="material-symbols-outlined text-[18px]" aria-hidden>local_gas_station</span>}>
              Gasto
            </Button>
          ) : null}
          {isAdmin ? (
            <>
              <Button variant="secondary" size="sm" onClick={() => setDialog("WITHDRAWAL")} leftIcon={<span className="material-symbols-outlined text-[18px]" aria-hidden>outbox</span>}>
                Entrega
              </Button>
              <Button size="sm" onClick={() => setDialog("CREDIT")} leftIcon={<span className="material-symbols-outlined text-[18px]" aria-hidden>add_card</span>}>
                Acreditar
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {book && book.pendingRebuildItems > 0 ? (
        <div className="mt-4 rounded-2xl border border-warning/30 bg-warning/5 p-4 text-sm text-on-surface">
          Faltan {book.pendingRebuildItems} movimientos históricos en este libro. Un administrador debe aplicar{" "}
          <span className="font-bold">Recalcular libro de caja</span> en Tesorería para que el saldo refleje toda la historia.
        </div>
      ) : null}

      <div className="mt-5 flex flex-wrap items-end gap-3">
        <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">
          Desde
          <input
            type="date"
            value={from}
            max={to}
            onChange={(e) => e.target.value && setFrom(e.target.value)}
            className="mt-1 block rounded-xl border border-white/10 bg-surface-container-lowest px-3 py-2 text-sm font-normal normal-case tracking-normal text-on-surface outline-none hover:border-primary/20 focus:border-primary/50"
          />
        </label>
        <label className="text-xs font-bold uppercase tracking-widest text-on-surface-variant">
          Hasta
          <input
            type="date"
            value={to}
            min={from}
            max={today}
            onChange={(e) => e.target.value && setTo(e.target.value)}
            className="mt-1 block rounded-xl border border-white/10 bg-surface-container-lowest px-3 py-2 text-sm font-normal normal-case tracking-normal text-on-surface outline-none hover:border-primary/20 focus:border-primary/50"
          />
        </label>
        <div className="flex gap-1">
          {[
            { label: "Hoy", from: today },
            { label: "7 días", from: addDays(today, -6) },
            { label: "30 días", from: addDays(today, -29) }
          ].map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setFrom(p.from);
                setTo(today);
              }}
              className={[
                "rounded-lg px-3 py-2 text-xs font-bold transition-colors",
                from === p.from && to === today ? "bg-primary/15 text-primary" : "text-on-surface-variant hover:bg-white/5 hover:text-on-surface"
              ].join(" ")}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {bookQuery.isLoading ? <p className="mt-6 text-sm text-on-surface-variant">Cargando libro…</p> : null}
      {bookQuery.isError ? <p className="mt-6 text-sm text-error">{getApiErrorMessage(bookQuery.error)}</p> : null}

      {book ? (
        <>
          <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              { label: `Saldo al ${ymdToEs(book.from)}`, value: book.openingBalance, tone: "text-on-surface" },
              { label: "Entradas", value: totalIn, tone: "text-primary" },
              { label: "Salidas", value: totalOut, tone: "text-error" },
              { label: `Saldo al cierre ${ymdToEs(book.to)}`, value: book.closingBalance, tone: book.closingBalance < 0 ? "text-error" : "text-on-surface" }
            ].map((k) => (
              <div key={k.label} className="rounded-2xl border border-white/5 bg-surface-container p-4">
                <p className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">{k.label}</p>
                <p className={`mt-1 font-headline text-lg font-extrabold tabular-nums ${k.tone}`}>{formatCOP(k.value)}</p>
              </div>
            ))}
          </div>

          {book.movements.length === 0 ? (
            <p className="mt-6 rounded-2xl border border-dashed border-white/10 p-6 text-center text-sm text-on-surface-variant">
              Sin movimientos de caja en este periodo.
            </p>
          ) : (
            <ul className="mt-5 divide-y divide-white/5 overflow-hidden rounded-2xl border border-white/5">
              {[...book.movements].reverse().map((m) => {
                const meta = cashKindMeta[m.kind];
                const positive = m.amount >= 0;
                const corrected = Boolean(m.correctedById);
                return (
                  <li
                    key={m.id}
                    className="flex flex-col gap-2 bg-surface-container px-4 py-3 transition-colors hover:bg-surface-container-high sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${positive ? "bg-primary/10 text-primary" : "bg-error/10 text-error"}`}
                      >
                        <span className="material-symbols-outlined text-[20px]" aria-hidden>
                          {meta.icon}
                        </span>
                      </span>
                      <div className="min-w-0">
                        <p className={`truncate text-sm font-bold ${corrected ? "text-on-surface-variant line-through" : "text-on-surface"}`}>
                          {meta.label}
                          {m.clientName ? ` · ${m.clientName}` : ""}
                        </p>
                        <p className="truncate text-xs text-on-surface-variant">
                          {ymdToEs(m.businessDate)}
                          {m.createdByName ? ` · ${m.createdByName}` : ""}
                          {m.description ? ` · ${m.description}` : ""}
                          {corrected ? " · corregido" : ""}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-4 sm:justify-end">
                      <div className="text-right">
                        <p className={`text-sm font-extrabold tabular-nums ${positive ? "text-primary" : "text-error"}`}>
                          {positive ? "+" : ""}
                          {formatCOP(m.amount)}
                        </p>
                        <p className="text-[11px] tabular-nums text-on-surface-variant">Saldo {formatCOP(m.runningBalance)}</p>
                      </div>
                      {isAdmin && m.correctable ? (
                        <Button
                          variant="danger-ghost"
                          size="sm"
                          loading={correctMutation.isPending && correctMutation.variables?.id === m.id}
                          onClick={async () => {
                            const result = await confirm({
                              title: `¿Corregir "${meta.label}" de ${formatCOP(Math.abs(m.amount))}?`,
                              description:
                                "Se registra hoy un movimiento contrario que lo cancela. El original queda en el historial.",
                              confirmLabel: "Corregir",
                              tone: "danger",
                              reasonLabel: "Motivo",
                              reasonRequired: true
                            });
                            if (result.confirmed) correctMutation.mutate({ id: m.id, reason: result.reason });
                          }}
                        >
                          Corregir
                        </Button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : null}

      <AmountDialog
        open={dialog !== null}
        {...dialogProps}
        loading={movementMutation.isPending}
        error={movementMutation.isError ? getApiErrorMessage(movementMutation.error) : null}
        onCancel={() => {
          setDialog(null);
          movementMutation.reset();
        }}
        onConfirm={(amount, description) => {
          if (dialog) movementMutation.mutate({ kind: dialog, amount, description });
        }}
      />
    </section>
  );
};

export default CashBookPanel;
