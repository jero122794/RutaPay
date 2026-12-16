// frontend/app/(dashboard)/payments/page.tsx
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import TablePagination from "../../../components/ui/TablePagination";
import { useAuthStore, type UserRole } from "../../../store/authStore";
import { getEffectiveRoles } from "../../../lib/effective-roles";
import { DEFAULT_PAGE_SIZE, type PageSize } from "../../../lib/page-size";
import api from "../../../lib/api";
import { formatCOP } from "../../../lib/formatters";
import { formatBogotaDateFromString } from "../../../lib/bogota";
import { useDebouncedValue } from "../../../lib/useDebouncedValue";
import { getApiErrorMessage } from "../../../lib/api-error";
import Button from "../../../components/ui/Button";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import { useToast } from "../../../components/ui/Toast";

interface ListResponse<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
}

interface LoanItem {
  id: string;
  status: "ACTIVE" | "COMPLETED" | "DEFAULTED" | "RESTRUCTURED";
  clientId: string;
  clientName: string;
  totalAmount: number;
}

interface ScheduleItem {
  id: string;
  installmentNumber: number;
  dueDate: string;
  amount: number;
  latePenalty: number;
  totalDue: number;
  pendingAmount: number;
  paidAmount: number;
  principalPortion: number;
  interestPortion: number;
  paidCapital: number;
  paidInterest: number;
  pendingCapital: number;
  pendingInterest: number;
  status: "PENDING" | "PAID" | "OVERDUE" | "PARTIAL";
  paidAt: string | null;
}

type PaymentAllocation = "FULL" | "INTEREST" | "CAPITAL";

interface ScheduleResponse {
  data: ScheduleItem[];
}

interface PaymentItem {
  id: string;
  loanId: string;
  clientId: string;
  clientName: string;
  scheduleId: string | null;
  amount: number;
  capitalPaid: number;
  interestPaid: number;
  allocation: "CAPITAL" | "INTEREST" | "FULL" | null;
  method: "CASH" | "TRANSFER";
  status: "ACTIVE" | "REVERSED";
  notes: string | null;
  reversedAt: string | null;
  reversedById: string | null;
  reversalReason: string | null;
  createdAt: string;
}

interface PaymentListResponse {
  data: PaymentItem[];
  total: number;
  page: number;
  limit: number;
}

const allocationLabel = (allocation: "CAPITAL" | "INTEREST" | "FULL" | null): string => {
  if (allocation === "INTEREST") return "Interés";
  if (allocation === "CAPITAL") return "Capital";
  if (allocation === "FULL") return "Cuota completa";
  return "-";
};

const getErrorMessage = (error: unknown): string => getApiErrorMessage(error);

const scheduleStatusMeta: Record<ScheduleItem["status"], { label: string; tone: string; border: string }> = {
  PENDING: { label: "Pendiente", tone: "text-secondary", border: "border-secondary" },
  PARTIAL: { label: "Abono parcial", tone: "text-tertiary", border: "border-tertiary" },
  OVERDUE: { label: "Vencida", tone: "text-error", border: "border-error" },
  PAID: { label: "Pagada", tone: "text-primary", border: "border-primary" }
};

const loanStatusLabel: Record<LoanItem["status"], string> = {
  ACTIVE: "Activo",
  COMPLETED: "Pagado",
  DEFAULTED: "En mora",
  RESTRUCTURED: "Reestructurado"
};

interface PaymentFormValues {
  amount: number;
  allocation: PaymentAllocation;
  method: "CASH" | "TRANSFER";
  notes?: string;
}

const paymentFormSchema = z.object({
  amount: z.number().int().positive(),
  allocation: z.enum(["FULL", "INTEREST", "CAPITAL"]),
  method: z.enum(["CASH", "TRANSFER"]),
  notes: z.string().max(300).optional()
});

const PaymentsPage = (): JSX.Element => {
  const user = useAuthStore((state) => state.user);
  const hasAuthHydrated = useAuthStore((state) => state.hasAuthHydrated);
  const roles = useMemo((): UserRole[] => {
    if (!hasAuthHydrated) {
      return [];
    }
    return getEffectiveRoles(user);
  }, [hasAuthHydrated, user]);
  const hasRole = (r: UserRole): boolean => roles.includes(r);
  const rolesCacheKey = useMemo(() => [...roles].sort().join(","), [roles]);
  const queryClient = useQueryClient();

  const canRegister =
    hasRole("ROUTE_MANAGER") || hasRole("ADMIN") || hasRole("SUPER_ADMIN");
  const isClientView = hasRole("CLIENT") && !canRegister;

  const toast = useToast();
  const confirm = useConfirm();

  const [selectedLoanId, setSelectedLoanId] = useState<string>("");
  const [selectedLoanSnapshot, setSelectedLoanSnapshot] = useState<LoanItem | null>(null);
  const [loanSearchTerm, setLoanSearchTerm] = useState<string>("");
  const [isLoanSuggestOpen, setIsLoanSuggestOpen] = useState(false);
  const debouncedTerm = useDebouncedValue(loanSearchTerm, 250).trim();
  const effectiveTerm = debouncedTerm;

  // Collectors search loans by client; clients just list their own loans.
  const loansQuery = useQuery({
    queryKey: ["payments-loans-search", isClientView ? "__own__" : effectiveTerm],
    queryFn: async (): Promise<ListResponse<LoanItem>> => {
      const response = await api.get<ListResponse<LoanItem>>("/loans", {
        params: isClientView ? { page: 1, limit: 50 } : { page: 1, limit: 20, q: effectiveTerm }
      });
      return response.data;
    },
    enabled:
      hasAuthHydrated && Boolean(user) && (isClientView || (canRegister && effectiveTerm.length >= 1))
  });

  const availableLoansForPayment = useMemo(() => {
    const loans = loansQuery.data?.data ?? [];
    return loans.filter((loan) => loan.status !== "COMPLETED");
  }, [loansQuery.data]);

  // Deep link from loan detail: /payments?loanId=... preselects that loan.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const fromUrl = new URLSearchParams(window.location.search).get("loanId");
    if (!fromUrl) return;
    setSelectedLoanId(fromUrl);
    void api
      .get<{ data: LoanItem }>(`/loans/${fromUrl}`)
      .then((res) => {
        setSelectedLoanSnapshot(res.data.data);
        setLoanSearchTerm(res.data.data.clientName);
      })
      .catch(() => {
        setSelectedLoanId("");
      });
  }, []);

  // A collector must pick the loan explicitly: auto-selecting the first search hit made it
  // easy to register cash against the wrong client. Clients default to their first loan.
  const effectiveLoanId = useMemo((): string => {
    if (selectedLoanId) return selectedLoanId;
    if (isClientView) return availableLoansForPayment[0]?.id ?? "";
    return "";
  }, [availableLoansForPayment, selectedLoanId, isClientView]);

  const scheduleQuery = useQuery({
    queryKey: ["payment-schedule", effectiveLoanId],
    queryFn: async (): Promise<ScheduleResponse> => {
      const response = await api.get<ScheduleResponse>(`/loans/${effectiveLoanId}/schedule`);
      return response.data;
    },
    enabled: hasAuthHydrated && Boolean(user) && Boolean(effectiveLoanId) && canRegister
  });

  const [selectedInstallmentNumber, setSelectedInstallmentNumber] = useState<number | "">("");

  const availableSchedules = useMemo(() => {
    return (scheduleQuery.data?.data ?? []).filter((item) => item.status !== "PAID");
  }, [scheduleQuery.data]);

  const effectiveInstallmentNumber = useMemo(() => {
    if (selectedInstallmentNumber !== "") return selectedInstallmentNumber;
    return availableSchedules[0]?.installmentNumber ?? "";
  }, [selectedInstallmentNumber, availableSchedules]);

  const scheduleForSelection = useMemo(() => {
    if (!effectiveInstallmentNumber) return null;
    return (scheduleQuery.data?.data ?? []).find((item) => item.installmentNumber === effectiveInstallmentNumber) ?? null;
  }, [effectiveInstallmentNumber, scheduleQuery.data]);

  const [paymentsPage, setPaymentsPage] = useState(1);
  const [paymentsLimit, setPaymentsLimit] = useState<PageSize>(DEFAULT_PAGE_SIZE);
  const [clientPayPage, setClientPayPage] = useState(1);
  const [clientPayLimit, setClientPayLimit] = useState<PageSize>(DEFAULT_PAGE_SIZE);

  const paymentsQuery = useQuery({
    queryKey: ["payments-list", rolesCacheKey, paymentsPage, paymentsLimit],
    queryFn: async (): Promise<PaymentListResponse> => {
      const response = await api.get<PaymentListResponse>("/payments", {
        params: { page: paymentsPage, limit: paymentsLimit }
      });
      return response.data;
    },
    enabled: hasAuthHydrated && Boolean(user) && canRegister
  });

  const clientPaymentsQuery = useQuery({
    queryKey: ["payments-by-loan", effectiveLoanId, clientPayPage, clientPayLimit],
    queryFn: async (): Promise<PaymentListResponse> => {
      const response = await api.get<PaymentListResponse>(`/payments/loan/${effectiveLoanId}`, {
        params: { page: clientPayPage, limit: clientPayLimit }
      });
      return response.data;
    },
    // Clients: their history. Collectors: the "Últimos recaudos" panel of the selected loan.
    enabled: hasAuthHydrated && Boolean(user) && Boolean(effectiveLoanId)
  });

  useEffect(() => {
    const d = paymentsQuery.data;
    if (!d) return;
    if (d.page !== paymentsPage) setPaymentsPage(d.page);
  }, [paymentsQuery.data, paymentsPage]);

  useEffect(() => {
    const d = clientPaymentsQuery.data;
    if (!d) return;
    if (d.page !== clientPayPage) setClientPayPage(d.page);
  }, [clientPaymentsQuery.data, clientPayPage]);

  useEffect(() => {
    setClientPayPage(1);
    setSelectedInstallmentNumber("");
  }, [effectiveLoanId]);

  const form = useForm<PaymentFormValues>({
    resolver: zodResolver(paymentFormSchema),
    defaultValues: {
      amount: 0,
      allocation: "FULL",
      method: "CASH",
      notes: ""
    },
    mode: "onChange"
  });

  const allocation = form.watch("allocation");
  const amountValue = form.watch("amount");

  // Outstanding for the bucket the operator is paying into.
  const allocationMax = useMemo((): number => {
    if (!scheduleForSelection) return 0;
    if (allocation === "INTEREST") return scheduleForSelection.pendingInterest;
    if (allocation === "CAPITAL") return scheduleForSelection.pendingCapital;
    return scheduleForSelection.pendingAmount;
  }, [allocation, scheduleForSelection]);

  const exceedsAllocation = useMemo((): boolean => {
    if (!scheduleForSelection) return false;
    return Number.isFinite(amountValue) && amountValue > allocationMax;
  }, [amountValue, allocationMax, scheduleForSelection]);

  const paymentIdempotencyKeyRef = useRef<string | null>(null);
  const selectedClientNameRef = useRef<string>("-");

  const { mutateAsync, isPending } = useMutation({
    mutationFn: async (values: PaymentFormValues): Promise<void> => {
      if (!effectiveLoanId) {
        throw new Error("Selecciona un préstamo.");
      }
      if (!scheduleForSelection) {
        throw new Error("Selecciona una cuota pendiente o parcial.");
      }

      if (typeof crypto === "undefined" || !crypto.randomUUID) {
        throw new Error("Tu navegador no admite operaciones seguras de pago. Actualiza el navegador.");
      }
      const idemKey = paymentIdempotencyKeyRef.current ?? crypto.randomUUID();
      paymentIdempotencyKeyRef.current = idemKey;

      await api.post(
        "/payments",
        {
          loanId: effectiveLoanId,
          scheduleId: scheduleForSelection.id,
          amount: values.amount,
          allocation: values.allocation,
          method: values.method,
          notes: values.notes ? values.notes : undefined
        },
        { headers: { "X-Idempotency-Key": idemKey } }
      );
    },
    onError: (error) => {
      toast.error("No se registró el pago", getErrorMessage(error));
    },
    onSuccess: async (_data, values) => {
      paymentIdempotencyKeyRef.current = null;
      toast.success("Pago registrado", `${formatCOP(values.amount)} · ${selectedClientNameRef.current}`);
      form.reset({ amount: 0, allocation: "FULL", method: "CASH", notes: "" });
      setSelectedInstallmentNumber("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["payments-list"] }),
        queryClient.invalidateQueries({ queryKey: ["payments-loans"] }),
        queryClient.invalidateQueries({ queryKey: ["payment-schedule", effectiveLoanId] }),
        queryClient.invalidateQueries({ queryKey: ["payments-by-loan", effectiveLoanId] }),
        queryClient.invalidateQueries({ queryKey: ["loans-list"] }),
        queryClient.invalidateQueries({ queryKey: ["loan-detail", effectiveLoanId] })
      ]);
    }
  });

  const onSubmit = async (values: PaymentFormValues): Promise<void> => {
    if (!scheduleForSelection) return;
    const isPartial = values.amount < allocationMax;
    const result = await confirm({
      title: `¿Registrar ${formatCOP(values.amount)}?`,
      description: (
        <div className="space-y-1">
          <p>
            <span className="font-semibold text-on-surface">{selectedClientNameRef.current}</span> · cuota #
            {scheduleForSelection.installmentNumber}
          </p>
          <p>
            {allocationLabel(values.allocation)} · {values.method === "CASH" ? "Efectivo" : "Transferencia"}
            {isPartial ? ` · quedará pendiente ${formatCOP(allocationMax - values.amount)}` : " · cubre el saldo"}
          </p>
        </div>
      ),
      confirmLabel: "Registrar pago"
    });
    if (!result.confirmed) return;
    try {
      await mutateAsync(values);
    } catch {
      // Feedback handled in onError; keep the form values so the operator can retry.
    }
  };

  const canReverse = hasRole("SUPER_ADMIN") || hasRole("ADMIN");

  const paymentRowCanReverse = (p: PaymentItem): boolean => {
    if (p.status === "REVERSED") {
      return false;
    }
    if (!p.scheduleId) {
      return false;
    }
    return true;
  };

  const reversePaymentMutation = useMutation({
    mutationFn: async ({ paymentId, reason }: { paymentId: string; reason: string }): Promise<void> => {
      await api.post(`/payments/${paymentId}/reverse`, { reason });
    },
    onError: (error) => {
      toast.error("No se pudo anular el pago", getErrorMessage(error));
    },
    onSuccess: async () => {
      toast.success("Pago anulado", "La cuota volvió a quedar con saldo pendiente.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["payments-list"] }),
        queryClient.invalidateQueries({ queryKey: ["payments-by-loan", effectiveLoanId] }),
        queryClient.invalidateQueries({ queryKey: ["payment-schedule", effectiveLoanId] }),
        queryClient.invalidateQueries({ queryKey: ["payments-loans"] }),
        queryClient.invalidateQueries({ queryKey: ["loans-list"] }),
        queryClient.invalidateQueries({ queryKey: ["loan-detail", effectiveLoanId] })
      ]);
    }
  });

  const showRegister = canRegister;

  const selectedLoan = useMemo((): LoanItem | null => {
    if (!effectiveLoanId) return null;
    return (
      availableLoansForPayment.find((l) => l.id === effectiveLoanId) ??
      (selectedLoanSnapshot?.id === effectiveLoanId ? selectedLoanSnapshot : null)
    );
  }, [availableLoansForPayment, effectiveLoanId, selectedLoanSnapshot]);

  const selectedClientName = selectedLoan?.clientName ?? "-";
  selectedClientNameRef.current = selectedClientName;


  const scheduleStats = useMemo(() => {
    const items = scheduleQuery.data?.data ?? [];
    const total = items.length;
    const paid = items.filter((i) => i.status === "PAID").length;
    const pct = total > 0 ? Math.round((paid / total) * 100) : 0;
    const totalAmortized = items.reduce((acc, i) => acc + (i.paidAmount ?? 0), 0);
    return { total, paid, pct, totalAmortized };
  }, [scheduleQuery.data]);

  const loanLastPayments = useMemo(() => {
    const items = clientPaymentsQuery.data?.data ?? [];
    return items.slice(0, 3);
  }, [clientPaymentsQuery.data]);

  if (!hasAuthHydrated) {
    return (
      <section className="rounded-xl border border-outline-variant/10 bg-surface-container-low p-6">
        <p className="text-sm text-on-surface-variant">Cargando…</p>
      </section>
    );
  }

  return (
    <section className="min-w-0">
      <div className="mx-auto max-w-5xl space-y-8 p-4 md:p-8">
        <nav className="flex items-center gap-2 text-xs font-medium text-on-surface-variant">
          <Link href="/overview" className="hover:text-primary">
            Inicio
          </Link>
          <span className="text-on-surface-variant/60">/</span>
          <span className="text-primary">Pagos</span>
        </nav>

        <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <h1 className="text-4xl font-extrabold tracking-tight text-on-surface" style={{ fontFamily: "var(--font-headline, Manrope), sans-serif" }}>
              Pagos
            </h1>
            <p className="mt-2 text-lg text-on-surface-variant">Registra cobros y consulta historial.</p>
          </div>
          <Link
            href="/loans"
            className="inline-flex items-center gap-2 font-semibold text-primary hover:underline decoration-2 underline-offset-4"
          >
            <span>Ver préstamos</span>
            <span aria-hidden className="text-lg">→</span>
          </Link>
        </header>

        {loansQuery.isError ? (
          <div className="rounded-xl border border-outline-variant/10 bg-surface-container-low p-6">
            <p className="text-sm text-error">{getErrorMessage(loansQuery.error)}</p>
          </div>
        ) : null}

        {isClientView ? (
          <div className="rounded-xl border border-outline-variant/10 bg-surface-container-low p-6">
            <h2 className="text-lg font-semibold text-on-surface">Tus pagos</h2>
            <p className="mt-1 text-sm text-on-surface-variant">Consulta tu historial por préstamo.</p>

            <div className="mt-4 space-y-2">
              <label className="px-1 text-xs font-bold uppercase tracking-widest text-on-surface-variant">
                Préstamo
              </label>
              <select
                className="w-full appearance-none rounded-xl border-2 border-transparent bg-surface-container-lowest p-4 text-on-surface outline-none focus:border-primary/40"
                value={effectiveLoanId}
                onChange={(e) => setSelectedLoanId(e.target.value)}
              >
                {availableLoansForPayment.map((loan, index) => (
                  <option key={loan.id} value={loan.id}>
                    Préstamo {index + 1} • {formatCOP(loan.totalAmount)} • {loanStatusLabel[loan.status]}
                  </option>
                ))}
              </select>
            </div>

            {availableLoansForPayment.length === 0 ? (
              <p className="mt-4 text-sm text-on-surface-variant">No tienes préstamos activos para pagos.</p>
            ) : null}

            {clientPaymentsQuery.isLoading ? (
              <p className="mt-4 text-sm text-on-surface-variant">Cargando pagos...</p>
            ) : null}

            {clientPaymentsQuery.isError ? (
              <p className="mt-4 text-sm text-error">{getErrorMessage(clientPaymentsQuery.error)}</p>
            ) : null}

            {clientPaymentsQuery.data ? (
              <div className="mt-4">
                <div className="rutapay-table-wrap">
                  {clientPaymentsQuery.data.total === 0 ? (
                    <p className="text-sm text-on-surface-variant">Aún no tienes pagos registrados.</p>
                  ) : (
                    <table className="rutapay-table rutapay-table--responsive">
                      <thead>
                        <tr>
                          <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
                            Fecha
                          </th>
                          <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
                            Valor
                          </th>
                          <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
                            Nota
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {clientPaymentsQuery.data.data.map((p) => (
                          <tr key={p.id} className="border-t border-outline-variant/10">
                            <td data-label="Fecha" className="px-3 py-3 text-sm text-on-surface-variant">
                              {formatBogotaDateFromString(p.createdAt)}
                            </td>
                            <td data-label="Valor" className="px-3 py-3 text-sm font-semibold text-primary">
                              {formatCOP(p.amount)}
                            </td>
                            <td data-label="Nota" className="px-3 py-3 text-sm text-on-surface-variant">
                              {p.notes ?? "-"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
                {clientPaymentsQuery.data.total > 0 ? (
                  <TablePagination
                    page={clientPayPage}
                    limit={clientPayLimit}
                    total={clientPaymentsQuery.data.total}
                    onPageChange={setClientPayPage}
                    onLimitChange={(next) => {
                      setClientPayLimit(next);
                      setClientPayPage(1);
                    }}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {showRegister ? (
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <div className="relative overflow-hidden rounded-xl bg-surface-container-low p-8 shadow-2xl lg:col-span-8">
              <div className="pointer-events-none absolute right-0 top-0 h-32 w-32 rounded-full bg-primary opacity-[0.03] blur-3xl -mr-16 -mt-16" />
              <div className="mb-8 flex items-center gap-3">
                <span className="text-primary" aria-hidden>
                  ＋
                </span>
                <h3 className="text-xl font-bold text-on-surface" style={{ fontFamily: "var(--font-headline, Manrope), sans-serif" }}>
                  Registrar pago
                </h3>
              </div>

              <div className="space-y-6">
                <div className="space-y-2">
                  <label className="px-1 text-xs font-bold uppercase tracking-widest text-on-surface-variant">
                    Préstamo
                  </label>
                  <input
                    type="search"
                    className="w-full rounded-xl border-2 border-transparent bg-surface-container-lowest p-4 text-on-surface outline-none placeholder:text-outline focus:border-primary/40"
                    placeholder="Escribe el nombre o documento del cliente"
                    value={loanSearchTerm}
                    onChange={(e) => {
                      setLoanSearchTerm(e.target.value);
                      setIsLoanSuggestOpen(true);
                      if (selectedLoanId) {
                        setSelectedLoanId("");
                        setSelectedLoanSnapshot(null);
                      }
                    }}
                    aria-autocomplete="list"
                    aria-expanded={isLoanSuggestOpen}
                    onFocus={() => setIsLoanSuggestOpen(true)}
                    onBlur={() => setIsLoanSuggestOpen(false)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        setIsLoanSuggestOpen(false);
                      }
                    }}
                  />
                  {isLoanSuggestOpen && effectiveTerm.length >= 1 ? (
                    <div
                      className="max-h-56 overflow-y-auto rounded-xl border border-outline-variant/10 bg-surface-container-lowest"
                      onMouseDown={(e) => {
                        // Prevent input blur so clicking an option works.
                        e.preventDefault();
                      }}
                    >
                      {loansQuery.isLoading ? (
                        <p className="px-4 py-3 text-sm text-on-surface-variant">Buscando...</p>
                      ) : availableLoansForPayment.length === 0 ? (
                        <p className="px-4 py-3 text-sm text-on-surface-variant">Sin resultados.</p>
                      ) : (
                        availableLoansForPayment.slice(0, 8).map((loan) => {
                          const isActive = loan.id === effectiveLoanId;
                          return (
                            <button
                              key={loan.id}
                              type="button"
                              onClick={() => {
                                setSelectedLoanId(loan.id);
                                setSelectedLoanSnapshot(loan);
                                setLoanSearchTerm(loan.clientName);
                                setIsLoanSuggestOpen(false);
                              }}
                              className={[
                                "flex w-full items-center justify-between gap-3 border-b border-outline-variant/10 px-4 py-3 text-left text-sm transition-colors last:border-b-0",
                                isActive
                                  ? "bg-primary/10 text-primary"
                                  : "text-on-surface hover:bg-primary/5 hover:text-primary focus-visible:bg-primary/5"
                              ].join(" ")}
                            >
                              <span className="min-w-0">
                                <span className="block truncate font-semibold">{loan.clientName}</span>
                                <span className="block text-[11px] text-on-surface-variant">
                                  {loanStatusLabel[loan.status]} · #{loan.id.slice(-6).toUpperCase()}
                                </span>
                              </span>
                              <span className="shrink-0 text-xs font-semibold tabular-nums text-on-surface-variant">
                                {formatCOP(loan.totalAmount)}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  ) : null}
                </div>

                {!effectiveLoanId ? (
                  <div className="flex items-center gap-3 rounded-xl border border-dashed border-white/10 bg-surface-container-lowest/50 p-4 text-sm text-on-surface-variant">
                    <span className="material-symbols-outlined text-primary" aria-hidden>
                      person_search
                    </span>
                    Busca al cliente por nombre o documento y elige su préstamo para ver las cuotas pendientes.
                  </div>
                ) : selectedLoan ? (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-on-surface">{selectedLoan.clientName}</p>
                      <p className="text-xs text-on-surface-variant">
                        {loanStatusLabel[selectedLoan.status]} · Total {formatCOP(selectedLoan.totalAmount)}
                      </p>
                    </div>
                    <Link
                      href={`/loans/${selectedLoan.id}`}
                      className="shrink-0 rounded-lg px-2 py-1 text-xs font-bold text-primary hover:bg-primary/10"
                    >
                      Ver préstamo
                    </Link>
                  </div>
                ) : null}

                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className="px-1 text-xs font-bold uppercase tracking-widest text-on-surface-variant">
                      Cuota activa
                    </label>
                    <select
                      className="w-full appearance-none rounded-xl border-2 border-transparent bg-surface-container-lowest p-4 text-on-surface outline-none focus:border-primary/40"
                      value={effectiveInstallmentNumber}
                      onChange={(e) => setSelectedInstallmentNumber(Number(e.target.value))}
                      disabled={availableSchedules.length === 0}
                    >
                      {availableSchedules.map((item) => (
                        <option key={item.installmentNumber} value={item.installmentNumber}>
                          #{item.installmentNumber} • {formatBogotaDateFromString(item.dueDate)} •{" "}
                          {formatCOP(item.pendingAmount)}
                          {item.status === "OVERDUE" ? " • vencida" : item.status === "PARTIAL" ? " • parcial" : ""}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-2">
                    <label className="px-1 text-xs font-bold uppercase tracking-widest text-on-surface-variant">
                      Método de pago
                    </label>
                    <select
                      className="w-full appearance-none rounded-xl border-2 border-transparent bg-surface-container-lowest p-4 text-on-surface outline-none focus:border-primary/40"
                      {...form.register("method")}
                    >
                      <option value="CASH">Efectivo</option>
                      <option value="TRANSFER">Transferencia</option>
                    </select>
                  </div>
                </div>

                {scheduleQuery.isLoading ? (
                  <p className="text-sm text-on-surface-variant">Cargando cuotas...</p>
                ) : null}
                {scheduleQuery.isError ? (
                  <p className="text-sm text-error">{getErrorMessage(scheduleQuery.error)}</p>
                ) : null}
                {availableSchedules.length === 0 && scheduleQuery.data ? (
                  <p className="text-sm text-on-surface-variant">No hay cuotas pendientes para este préstamo.</p>
                ) : null}

                {scheduleForSelection ? (
                  <div
                    className={[
                      "rounded-xl border-l-4 bg-surface-container-highest p-5",
                      scheduleStatusMeta[scheduleForSelection.status].border
                    ].join(" ")}
                  >
                    <div className="mb-3 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full bg-current ${scheduleStatusMeta[scheduleForSelection.status].tone}`}
                          aria-hidden
                        />
                        <span
                          className={`text-xs font-bold uppercase tracking-wider ${scheduleStatusMeta[scheduleForSelection.status].tone}`}
                        >
                          {scheduleStatusMeta[scheduleForSelection.status].label}
                        </span>
                      </div>
                      <span className="text-xs font-medium text-on-surface-variant">
                        Vencimiento: {formatBogotaDateFromString(scheduleForSelection.dueDate)}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
                      <div className="rounded-lg bg-surface-container-low p-3">
                        <p className="text-xs uppercase tracking-wider text-on-surface-variant">Total cuota</p>
                        <p className="mt-1 font-bold text-on-surface">{formatCOP(scheduleForSelection.totalDue)}</p>
                      </div>
                      <div className="rounded-lg bg-surface-container-low p-3">
                        <p className="text-xs uppercase tracking-wider text-on-surface-variant">Capital pendiente</p>
                        <p className="mt-1 font-bold text-on-surface">{formatCOP(scheduleForSelection.pendingCapital)}</p>
                      </div>
                      <div className="rounded-lg bg-surface-container-low p-3">
                        <p className="text-xs uppercase tracking-wider text-on-surface-variant">Interés pendiente</p>
                        <p className="mt-1 font-bold text-on-surface">{formatCOP(scheduleForSelection.pendingInterest)}</p>
                      </div>
                    </div>
                  </div>
                ) : null}

                <form className="space-y-6" onSubmit={form.handleSubmit(onSubmit)}>
                  <div className="space-y-2">
                    <label className="px-1 text-xs font-bold uppercase tracking-widest text-on-surface-variant">
                      Destino del abono
                    </label>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {(
                        [
                          { value: "FULL", label: "Cuota completa", hint: "Interés y luego capital" },
                          { value: "INTEREST", label: "Solo interés", hint: "No toca el capital" },
                          { value: "CAPITAL", label: "Solo capital", hint: "No toca el interés" }
                        ] as { value: PaymentAllocation; label: string; hint: string }[]
                      ).map((option) => {
                        const isActive = allocation === option.value;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            onClick={() =>
                              form.setValue("allocation", option.value, { shouldValidate: true, shouldDirty: true })
                            }
                            className={[
                              "flex flex-row items-center justify-between gap-2 rounded-xl border-2 p-3 text-left transition-colors sm:flex-col sm:items-start sm:justify-start sm:gap-1",
                              isActive
                                ? "border-primary bg-primary/10"
                                : "border-transparent bg-surface-container-lowest hover:border-primary/30"
                            ].join(" ")}
                          >
                            <span
                              className={[
                                "whitespace-nowrap text-sm font-bold",
                                isActive ? "text-primary" : "text-on-surface"
                              ].join(" ")}
                            >
                              {option.label}
                            </span>
                            <span className="text-right text-[11px] leading-tight text-on-surface-variant sm:text-left">
                              {option.hint}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {scheduleForSelection ? (
                      <button
                        type="button"
                        onClick={() => form.setValue("amount", allocationMax, { shouldValidate: true, shouldDirty: true })}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-primary transition-colors hover:bg-primary/10"
                      >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden>
                          bolt
                        </span>
                        Cobrar saldo completo: {formatCOP(allocationMax)}
                      </button>
                    ) : null}
                  </div>

                  <div className="space-y-2">
                    <label className="px-1 text-xs font-bold uppercase tracking-widest text-on-surface-variant">
                      Monto recibido (COP)
                    </label>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-6 top-1/2 -translate-y-1/2 text-2xl font-black text-primary">
                        $
                      </span>
                      <input
                        type="number"
                        step={1}
                        min={1}
                        inputMode="numeric"
                        className="w-full rounded-xl border-2 border-transparent bg-surface-container-lowest py-6 pl-12 pr-6 text-4xl font-extrabold tabular-nums text-primary outline-none transition-colors placeholder:text-surface-container-highest hover:border-primary/20 focus:border-primary"
                        placeholder="0"
                        {...form.register("amount", { valueAsNumber: true })}
                      />
                    </div>
                    {form.formState.errors.amount?.message ? (
                      <p className="text-xs text-error">{form.formState.errors.amount.message}</p>
                    ) : null}
                    {exceedsAllocation ? (
                      <p className="text-xs text-error">
                        {allocation === "INTEREST"
                          ? "El abono supera el interés pendiente de esta cuota."
                          : allocation === "CAPITAL"
                            ? "El abono supera el capital pendiente de esta cuota."
                            : "El abono supera el total pendiente de esta cuota."}
                      </p>
                    ) : null}
                  </div>

                  <div className="space-y-2">
                    <label className="px-1 text-xs font-bold uppercase tracking-widest text-on-surface-variant">
                      Notas (opcional)
                    </label>
                    <textarea
                      rows={3}
                      className="w-full resize-none rounded-xl border-2 border-transparent bg-surface-container-lowest p-4 text-on-surface outline-none placeholder:text-outline focus:border-primary/40"
                      placeholder="Añade detalles sobre el recaudo..."
                      {...form.register("notes")}
                    />
                    {form.formState.errors.notes?.message ? (
                      <p className="text-xs text-error">{form.formState.errors.notes.message}</p>
                    ) : null}
                  </div>

                  <div className="space-y-4 pt-2">
                    <Button
                      type="submit"
                      size="lg"
                      fullWidth
                      loading={isPending}
                      loadingText="Registrando…"
                      disabled={
                        !effectiveLoanId ||
                        !scheduleForSelection ||
                        availableSchedules.length === 0 ||
                        exceedsAllocation ||
                        !form.formState.isValid
                      }
                      className="py-5 text-lg font-black tracking-tight"
                    >
                      Registrar pago
                    </Button>
                    {availableSchedules.length > 0 &&
                    effectiveLoanId &&
                    scheduleForSelection &&
                    !form.formState.isValid ? (
                      <p className="px-8 text-center text-xs font-medium italic leading-relaxed text-on-surface-variant">
                        Indica un monto recibido válido (entero mayor que 0) para activar esta acción.
                      </p>
                    ) : null}
                  </div>
                </form>
              </div>
            </div>

            <aside className="space-y-6 lg:col-span-4">
              <div className="rounded-xl bg-surface-container-highest p-6 shadow-xl">
                <h4 className="mb-6 text-sm font-bold uppercase tracking-widest text-primary">Detalles del cliente</h4>
                <div className="mb-6 flex items-center gap-4">
                  <div className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-primary/30 bg-surface-container-high text-primary">
                    <span className="text-lg font-black" aria-hidden>
                      {selectedClientName.slice(0, 1).toUpperCase()}
                    </span>
                  </div>
                  <div>
                    <p className="text-lg font-bold text-on-surface">{selectedClientName}</p>
                    <p className="text-xs text-on-surface-variant">
                      Progreso: <span className="font-semibold text-primary">{scheduleStats.pct}%</span>
                    </p>
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-on-surface-variant">Pagos realizados</span>
                    <span className="font-bold text-on-surface">
                      {scheduleStats.paid} / {scheduleStats.total}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-surface">
                    <div
                      className="h-full bg-primary shadow-[0_0_8px_rgba(105,246,184,0.5)]"
                      style={{ width: `${Math.min(100, Math.max(0, scheduleStats.pct))}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between pt-2 text-sm">
                    <span className="text-on-surface-variant">Total amortizado</span>
                    <span className="font-bold tracking-tight text-primary">{formatCOP(scheduleStats.totalAmortized)}</span>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-outline-variant/10 bg-surface-container-low p-6">
                <h4 className="mb-4 text-sm font-bold text-on-surface">Últimos recaudos</h4>
                {!effectiveLoanId ? (
                  <p className="text-sm text-on-surface-variant">Selecciona un préstamo para ver sus recaudos.</p>
                ) : clientPaymentsQuery.isLoading ? (
                  <p className="text-sm text-on-surface-variant">Cargando…</p>
                ) : loanLastPayments.length === 0 ? (
                  <p className="text-sm text-on-surface-variant">Aún no hay recaudos para este préstamo.</p>
                ) : (
                  <div className="space-y-4">
                    {loanLastPayments.map((p) => (
                      <div key={p.id} className="flex items-center justify-between rounded-lg bg-surface p-3">
                        <div className="flex items-center gap-3">
                          <div className="flex h-8 w-8 items-center justify-center rounded bg-surface-container-highest text-primary">
                            <span className="text-sm" aria-hidden>
                              ✓
                            </span>
                          </div>
                          <div>
                            <p className="text-xs font-bold text-on-surface">
                              {p.status === "REVERSED" ? "Pago anulado" : allocationLabel(p.allocation)}
                            </p>
                            <p className="text-[10px] text-on-surface-variant">{formatBogotaDateFromString(p.createdAt)}</p>
                          </div>
                        </div>
                        <span className="text-xs font-extrabold text-on-surface">{formatCOP(p.amount)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          </div>
        ) : null}

        {showRegister ? (
          <div className="rounded-xl border border-outline-variant/10 bg-surface-container-low p-6">
            <h2 className="text-lg font-semibold text-on-surface">Historial de pagos</h2>
            {canReverse ? (
              <p className="mt-2 text-xs text-on-surface-variant">
                Los pagos en estado <span className="font-semibold text-on-surface">Activo</span> muestran{" "}
                <span className="font-semibold text-on-surface">Anular</span>. En pantallas estrechas, desplázate
                horizontalmente sobre la tabla.
              </p>
            ) : null}

            {paymentsQuery.isLoading ? <p className="mt-4 text-sm text-on-surface-variant">Cargando pagos...</p> : null}
            {paymentsQuery.isError ? (
              <p className="mt-4 text-sm text-error">{getErrorMessage(paymentsQuery.error)}</p>
            ) : null}

            {paymentsQuery.data ? (
              <div className="mt-4 w-full min-w-0">
                <div className="rutapay-table-wrap w-full min-w-0 max-w-full">
                  {paymentsQuery.data.total === 0 ? (
                    <p className="text-sm text-on-surface-variant">Aún no hay pagos registrados.</p>
                  ) : (
                    <table className="rutapay-table rutapay-table--responsive">
                      <thead>
                        <tr>
                          <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
                            Fecha
                          </th>
                          <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
                            Cliente
                          </th>
                          <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
                            Valor
                          </th>
                          <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
                            Destino
                          </th>
                          <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
                            Método
                          </th>
                          <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
                            Estado
                          </th>
                          <th className="px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-on-surface-variant">
                            Nota
                          </th>
                          <th className="sticky right-0 z-[1] min-w-[7rem] border-l border-outline-variant/10 bg-surface-container-low px-3 py-2 text-right text-xs font-semibold uppercase tracking-wider text-on-surface-variant shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.45)]">
                            Acciones
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {paymentsQuery.data.data.map((p) => (
                          <tr key={p.id} className="border-t border-outline-variant/10">
                            <td data-label="Fecha" className="px-3 py-3 text-sm text-on-surface-variant">
                              {formatBogotaDateFromString(p.createdAt)}
                            </td>
                            <td data-label="Cliente" className="px-3 py-3 text-sm text-on-surface-variant">{p.clientName}</td>
                            <td data-label="Valor" className="px-3 py-3 text-sm font-semibold text-primary">{formatCOP(p.amount)}</td>
                            <td data-label="Destino" className="px-3 py-3 text-sm text-on-surface-variant">
                              {allocationLabel(p.allocation)}
                            </td>
                            <td data-label="Método" className="px-3 py-3 text-sm text-on-surface-variant">
                              {p.method === "CASH" ? "Efectivo" : "Transferencia"}
                            </td>
                            <td data-label="Estado" className="px-3 py-3 text-sm text-on-surface-variant">
                              {p.status === "REVERSED" ? (
                                <span
                                  className="inline-flex items-center rounded-full bg-error/10 px-2 py-0.5 text-xs font-bold text-error"
                                  title={p.reversalReason ?? undefined}
                                >
                                  Anulado
                                </span>
                              ) : (
                                <span className="inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-xs font-bold text-primary">
                                  Activo
                                </span>
                              )}
                            </td>
                            <td data-label="Nota" className="px-3 py-3 text-sm text-on-surface-variant">{p.notes ?? "-"}</td>
                            <td
                              data-no-label="true"
                              data-align="end"
                              className="sticky right-0 z-[1] min-w-[7rem] border-l border-outline-variant/10 bg-surface-container-low px-3 py-3 text-right shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.45)]"
                            >
                              {canReverse && paymentRowCanReverse(p) ? (
                                <Button
                                  variant="danger-ghost"
                                  size="sm"
                                  loading={
                                    reversePaymentMutation.isPending &&
                                    reversePaymentMutation.variables?.paymentId === p.id
                                  }
                                  onClick={async () => {
                                    const result = await confirm({
                                      title: `¿Anular el pago de ${formatCOP(p.amount)}?`,
                                      description: `${p.clientName} · ${formatBogotaDateFromString(p.createdAt)}. El valor vuelve a quedar pendiente en la cuota. Esta acción queda registrada en auditoría.`,
                                      confirmLabel: "Anular pago",
                                      tone: "danger",
                                      reasonLabel: "Motivo de la anulación",
                                      reasonRequired: true
                                    });
                                    if (!result.confirmed) return;
                                    reversePaymentMutation.mutate({ paymentId: p.id, reason: result.reason });
                                  }}
                                >
                                  Anular
                                </Button>
                              ) : (
                                <span className="text-xs text-on-surface-variant">-</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
                {paymentsQuery.data.total > 0 ? (
                  <TablePagination
                    page={paymentsPage}
                    limit={paymentsLimit}
                    total={paymentsQuery.data.total}
                    onPageChange={setPaymentsPage}
                    onLimitChange={(next) => {
                      setPaymentsLimit(next);
                      setPaymentsPage(1);
                    }}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
};

export default PaymentsPage;
