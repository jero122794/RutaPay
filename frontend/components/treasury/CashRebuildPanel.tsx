// frontend/components/treasury/CashRebuildPanel.tsx
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../lib/api";
import { getApiErrorMessage } from "../../lib/api-error";
import { formatCOP } from "../../lib/formatters";
import Button from "../ui/Button";
import { useConfirm } from "../ui/ConfirmDialog";
import { useToast } from "../ui/Toast";
import { cashKindMeta, type CashMovementKind } from "./cash-labels";

interface RouteRebuild {
  routeId: string;
  routeName: string;
  balanceBefore: number;
  balanceAfter: number;
  missingCount: number;
  missingByKind: Record<string, { count: number; amount: number }>;
}

interface RebuildPreview {
  routes: RouteRebuild[];
  totalMissing: number;
}

/** Admin-only: shows the before/after of rebuilding the cash book from history, then applies it. */
const CashRebuildPanel = (): JSX.Element | null => {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const toast = useToast();

  const previewQuery = useQuery({
    queryKey: ["cash-rebuild-preview"],
    queryFn: async (): Promise<RebuildPreview> =>
      (await api.get<{ data: RebuildPreview }>("/treasury/cash-book/rebuild")).data.data
  });

  const applyMutation = useMutation({
    mutationFn: async (): Promise<RebuildPreview> =>
      (await api.post<{ data: RebuildPreview }>("/treasury/cash-book/rebuild")).data.data,
    onSuccess: async () => {
      toast.success("Libro de caja recalculado", "Los saldos de las rutas ahora salen del libro.");
      await queryClient.invalidateQueries();
    },
    onError: (error) => toast.error("No se pudo recalcular", getApiErrorMessage(error))
  });

  const preview = previewQuery.data;
  if (previewQuery.isLoading || !preview || preview.totalMissing === 0) return null;

  const changed = preview.routes.filter((r) => r.missingCount > 0);
  const negatives = changed.filter((r) => r.balanceAfter < 0);

  return (
    <section className="rounded-[2rem] border border-warning/30 bg-warning/5 p-6 md:p-8">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="max-w-2xl">
          <div className="flex items-center gap-3">
            <span className="material-symbols-outlined text-warning" aria-hidden>
              rule
            </span>
            <h3 className="font-headline text-xl font-bold text-on-surface">Recalcular libro de caja</h3>
          </div>
          <p className="mt-2 text-sm text-on-surface-variant">
            Hay {preview.totalMissing} movimientos históricos que el saldo actual de las rutas no refleja (préstamos
            desembolsados, cobros en efectivo y anulaciones). Revisa el antes y después antes de aplicarlo. Las
            transferencias no se cuentan como caja.
          </p>
          {negatives.length > 0 ? (
            <p className="mt-2 text-sm font-semibold text-error">
              {negatives.length === 1 ? "1 ruta queda" : `${negatives.length} rutas quedan`} en negativo: se prestó más
              efectivo del que se registró como crédito. Después de aplicar, acredita la diferencia si ese dinero sí se
              entregó.
            </p>
          ) : null}
        </div>
        <Button
          variant="primary"
          loading={applyMutation.isPending}
          loadingText="Recalculando…"
          onClick={async () => {
            const result = await confirm({
              title: "¿Aplicar el recálculo?",
              description: `Se registran ${preview.totalMissing} movimientos históricos y el saldo de ${changed.length} ruta(s) pasa a ser la suma del libro. Queda registrado en auditoría.`,
              confirmLabel: "Aplicar recálculo"
            });
            if (result.confirmed) applyMutation.mutate();
          }}
        >
          Aplicar recálculo
        </Button>
      </div>

      <div className="mt-6 overflow-x-auto rounded-2xl border border-white/5">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-surface-container-lowest/50 text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
            <tr>
              <th className="px-4 py-3">Ruta</th>
              <th className="px-4 py-3 text-right">Saldo actual</th>
              <th className="px-4 py-3 text-right">Saldo según libro</th>
              <th className="px-4 py-3">Movimientos que se agregan</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {changed.map((r) => (
              <tr key={r.routeId} className="bg-surface-container transition-colors hover:bg-surface-container-high">
                <td className="px-4 py-3 font-semibold text-on-surface">{r.routeName}</td>
                <td className="px-4 py-3 text-right tabular-nums text-on-surface-variant">{formatCOP(r.balanceBefore)}</td>
                <td className={`px-4 py-3 text-right font-bold tabular-nums ${r.balanceAfter < 0 ? "text-error" : "text-primary"}`}>
                  {formatCOP(r.balanceAfter)}
                </td>
                <td className="px-4 py-3 text-xs text-on-surface-variant">
                  {Object.entries(r.missingByKind)
                    .map(([k, v]) => `${cashKindMeta[k as CashMovementKind]?.label ?? k}: ${v.count} (${formatCOP(v.amount)})`)
                    .join(" · ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};

export default CashRebuildPanel;
