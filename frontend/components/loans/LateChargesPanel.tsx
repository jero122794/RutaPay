// frontend/components/loans/LateChargesPanel.tsx
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../lib/api";
import { getApiErrorMessage } from "../../lib/api-error";
import { formatBogotaDateFromString } from "../../lib/bogota";
import { formatCOP } from "../../lib/formatters";
import Button from "../ui/Button";
import { useConfirm } from "../ui/ConfirmDialog";
import { useToast } from "../ui/Toast";

export interface LateChargeItem {
  id: string;
  scheduleId: string;
  installmentNumber: number;
  type: "INSTALLMENT_LATE" | "TERM_OVERDUE";
  periodNumber: number | null;
  amount: number;
  status: "ACTIVE" | "REVERSED";
  appliedAt: string;
  appliedByName: string | null;
  reversedAt: string | null;
  reversedByName: string | null;
  reversalReason: string | null;
}

interface TermStatus {
  isPastTerm: boolean;
  daysPastTerm: number;
  periodsElapsed: number;
  periodsCharged: number;
  nextPeriodNumber: number;
  nextAvailableFrom: string;
  available: boolean;
  amount: number;
  targetScheduleId: string | null;
  reason: string | null;
  periodDays: number;
  endDate: string;
}

interface OverviewResponse {
  data: { charges: LateChargeItem[]; term: TermStatus };
}

interface LateChargesPanelProps {
  loanId: string;
  canApply: boolean;
  canReverse: boolean;
}

export const lateChargesQueryKey = (loanId: string): [string, string] => ["loan-late-charges", loanId];

const LateChargesPanel = ({ loanId, canApply, canReverse }: LateChargesPanelProps): JSX.Element | null => {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const toast = useToast();

  const overviewQuery = useQuery({
    queryKey: lateChargesQueryKey(loanId),
    queryFn: async (): Promise<OverviewResponse> => (await api.get<OverviewResponse>(`/loans/${loanId}/late-charges`)).data
  });

  const refresh = async (): Promise<void> => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: lateChargesQueryKey(loanId) }),
      queryClient.invalidateQueries({ queryKey: ["loan-schedule", loanId] }),
      queryClient.invalidateQueries({ queryKey: ["loan-detail", loanId] }),
      queryClient.invalidateQueries({ queryKey: ["payment-schedule", loanId] })
    ]);
  };

  const termMutation = useMutation({
    mutationFn: async (): Promise<void> => {
      await api.post(`/loans/${loanId}/late-charges/term`);
    },
    onSuccess: async () => {
      toast.success("Recargo por plazo vencido aplicado");
      await refresh();
    },
    onError: (error) => toast.error("No se aplicó el recargo", getApiErrorMessage(error))
  });

  const reverseMutation = useMutation({
    mutationFn: async ({ chargeId, reason }: { chargeId: string; reason: string }): Promise<void> => {
      await api.post(`/loans/${loanId}/late-charges/${chargeId}/reverse`, { reason });
    },
    onSuccess: async () => {
      toast.success("Recargo anulado");
      await refresh();
    },
    onError: (error) => toast.error("No se pudo anular el recargo", getApiErrorMessage(error))
  });

  if (overviewQuery.isLoading) {
    return (
      <section className="rounded-[2rem] border border-outline-variant/5 bg-surface-container-low p-8">
        <p className="text-sm text-on-surface-variant">Cargando recargos…</p>
      </section>
    );
  }
  if (overviewQuery.isError || !overviewQuery.data) {
    return (
      <section className="rounded-[2rem] border border-outline-variant/5 bg-surface-container-low p-8">
        <p className="text-sm text-error">{getApiErrorMessage(overviewQuery.error)}</p>
      </section>
    );
  }

  const { charges, term } = overviewQuery.data.data;
  const activeTotal = charges.filter((c) => c.status === "ACTIVE").reduce((acc, c) => acc + c.amount, 0);

  const onApplyTerm = async (): Promise<void> => {
    const result = await confirm({
      title: `¿Aplicar recargo de ${formatCOP(term.amount)}?`,
      description: (
        <div className="space-y-1">
          <p>
            El préstamo terminó el {formatBogotaDateFromString(term.endDate)} y lleva {term.daysPastTerm} días vencido.
          </p>
          <p>
            Se cobra una vuelta completa de interés (periodo {term.nextPeriodNumber}). Se suma a la cuota pendiente más
            antigua, así el siguiente pago lo cubre primero.
          </p>
        </div>
      ),
      confirmLabel: "Aplicar recargo",
      tone: "danger"
    });
    if (result.confirmed) termMutation.mutate();
  };

  const onReverse = async (charge: LateChargeItem): Promise<void> => {
    const result = await confirm({
      title: `¿Anular el recargo de ${formatCOP(charge.amount)}?`,
      description:
        "Solo se puede anular mientras ese valor siga sin pagar en la cuota. La anulación queda registrada en auditoría.",
      confirmLabel: "Anular recargo",
      tone: "danger",
      reasonLabel: "Motivo de la anulación",
      reasonRequired: true
    });
    if (result.confirmed) reverseMutation.mutate({ chargeId: charge.id, reason: result.reason });
  };

  return (
    <section className="rounded-[2rem] border border-outline-variant/5 bg-surface-container-low p-6 md:p-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="material-symbols-outlined text-error" aria-hidden>
            gavel
          </span>
          <h3 className="font-headline text-xl font-bold text-on-surface">Recargos por mora</h3>
        </div>
        {activeTotal > 0 ? (
          <span className="rounded-full bg-error/10 px-3 py-1 text-xs font-bold tabular-nums text-error">
            Vigentes: {formatCOP(activeTotal)}
          </span>
        ) : null}
      </div>

      <div
        className={[
          "rounded-2xl border p-5",
          term.available ? "border-error/30 bg-error/5" : "border-white/5 bg-surface-container"
        ].join(" ")}
      >
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-bold text-on-surface">Préstamo vencido (se pasó del plazo)</p>
            <p className="mt-1 text-xs text-on-surface-variant">
              Fecha final: {formatBogotaDateFromString(term.endDate)} · una vuelta de interés ({formatCOP(term.amount)}) por
              cada {term.periodDays} días de atraso.
              {term.periodsCharged > 0 ? ` Periodos cobrados: ${term.periodsCharged}.` : ""}
            </p>
            {!term.available && term.reason ? (
              <p className="mt-2 text-xs font-medium text-on-surface-variant">{term.reason}</p>
            ) : null}
          </div>
          {canApply ? (
            <Button
              variant={term.available ? "danger" : "secondary"}
              disabled={!term.available}
              loading={termMutation.isPending}
              loadingText="Aplicando…"
              onClick={onApplyTerm}
              className="shrink-0"
            >
              Aplicar recargo periodo {term.nextPeriodNumber}
            </Button>
          ) : null}
        </div>
      </div>

      <p className="mt-4 text-xs text-on-surface-variant">
        Las cuotas vencidas (excepto la última) admiten un recargo de su interés desde el plan de pagos, botón{" "}
        <span className="font-semibold text-on-surface">Aplicar recargo</span>.
      </p>

      {charges.length === 0 ? (
        <p className="mt-6 text-sm text-on-surface-variant">Este préstamo no tiene recargos.</p>
      ) : (
        <ul className="mt-6 divide-y divide-white/5 overflow-hidden rounded-2xl border border-white/5">
          {charges.map((c) => {
            const reversed = c.status === "REVERSED";
            return (
              <li
                key={c.id}
                className="flex flex-col gap-3 bg-surface-container px-4 py-3 transition-colors hover:bg-surface-container-high sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className={`text-sm font-bold ${reversed ? "text-on-surface-variant line-through" : "text-on-surface"}`}>
                    {c.type === "TERM_OVERDUE" ? `Plazo vencido · periodo ${c.periodNumber ?? 1}` : "Cuota vencida"} · cuota #
                    {c.installmentNumber}
                  </p>
                  <p className="text-xs text-on-surface-variant">
                    {formatBogotaDateFromString(c.appliedAt)}
                    {c.appliedByName ? ` · ${c.appliedByName}` : ""}
                    {reversed
                      ? ` · Anulado${c.reversedByName ? ` por ${c.reversedByName}` : ""}${c.reversalReason ? `: ${c.reversalReason}` : ""}`
                      : ""}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  <span className={`text-sm font-extrabold tabular-nums ${reversed ? "text-on-surface-variant" : "text-error"}`}>
                    {formatCOP(c.amount)}
                  </span>
                  {canReverse && !reversed ? (
                    <Button
                      variant="danger-ghost"
                      size="sm"
                      loading={reverseMutation.isPending && reverseMutation.variables?.chargeId === c.id}
                      onClick={() => void onReverse(c)}
                    >
                      Anular
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};

export default LateChargesPanel;
