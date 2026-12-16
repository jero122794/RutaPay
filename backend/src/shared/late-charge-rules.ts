// backend/src/shared/late-charge-rules.ts
// Pure business rules for late charges (recargos). No DB access: unit-tested.
//
// Rules agreed with the business (A3, B2, C2, D2, E1):
//  - E1  INSTALLMENT_LATE: only on an installment whose due DAY has passed (Bogotá), not
//        fully paid, not the last installment (the last one is covered by the term rule),
//        at most one active charge per installment. Amount = that installment's interest share.
//  - C2  Partial payments on the installment do NOT block a charge.
//  - A3  TERM_OVERDUE is loan-level: available once the loan's end date is over and the
//        loan still has balance. It is attached to the oldest unpaid installment so the
//        next payment collects it first.
//  - B2  Amount = one full round of the loan's interest, regardless of earlier
//        INSTALLMENT_LATE charges.
//  - D2  Repeatable: one charge per TERM_CHARGE_PERIOD_DAYS elapsed after the end date,
//        applied manually by the operator (never automatically).
import { installmentInterestPortionCOP } from "./late-penalty.js";

/** Length of each "se pasó del plazo" period after the loan end date. */
export const TERM_CHARGE_PERIOD_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface RuleLoan {
  status: "ACTIVE" | "COMPLETED" | "DEFAULTED" | "RESTRUCTURED";
  totalInterest: number;
  installmentCount: number;
  /** Bogotá midnight (05:00 UTC) of the last installment's due day. */
  endDate: Date;
}

export interface RuleSchedule {
  id: string;
  installmentNumber: number;
  /** Bogotá midnight (05:00 UTC) of the due day. */
  dueDate: Date;
  status: "PENDING" | "PAID" | "OVERDUE" | "PARTIAL";
  /** Capital + interest (incl. active charges) still owed on this installment. */
  pendingAmount: number;
}

export interface InstallmentChargeCheck {
  eligible: boolean;
  amount: number;
  reason: string | null;
}

export const checkInstallmentLateCharge = (
  loan: RuleLoan,
  schedule: RuleSchedule,
  hasActiveInstallmentCharge: boolean,
  startOfTodayBogota: Date
): InstallmentChargeCheck => {
  const amount = installmentInterestPortionCOP(
    Math.round(loan.totalInterest),
    loan.installmentCount,
    schedule.installmentNumber
  );
  const no = (reason: string): InstallmentChargeCheck => ({ eligible: false, amount, reason });

  if (loan.status === "COMPLETED") return no("El préstamo ya está pagado.");
  if (schedule.installmentNumber >= loan.installmentCount) {
    return no("La última cuota se cobra con el recargo por pasarse del plazo.");
  }
  if (schedule.status === "PAID" || schedule.pendingAmount <= 0) return no("La cuota ya está pagada.");
  if (schedule.dueDate.getTime() >= startOfTodayBogota.getTime()) {
    return no("La cuota aún no está vencida.");
  }
  if (hasActiveInstallmentCharge) return no("Esta cuota ya tiene un recargo aplicado.");
  if (amount <= 0) return no("El préstamo no tiene interés para calcular el recargo.");
  return { eligible: true, amount, reason: null };
};

export interface TermChargeStatus {
  /** Loan end date is over (today is after it). */
  isPastTerm: boolean;
  /** Days since the end date (0 if not past term). */
  daysPastTerm: number;
  /** How many periods have started since the end date. */
  periodsElapsed: number;
  /** Active TERM_OVERDUE charges already applied. */
  periodsCharged: number;
  nextPeriodNumber: number;
  /** Bogotá day (YYYY-MM-DD) from which the next period can be charged. */
  nextAvailableFrom: string;
  available: boolean;
  amount: number;
  targetScheduleId: string | null;
  reason: string | null;
}

const ymdOfBogotaMidnight = (d: Date): string =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bogota",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(d);

export const computeTermChargeStatus = (
  loan: RuleLoan,
  schedules: RuleSchedule[],
  /** periodNumber of each ACTIVE TERM_OVERDUE charge. */
  activeTermPeriods: number[],
  startOfTodayBogota: Date
): TermChargeStatus => {
  const amount = Math.round(loan.totalInterest);
  const daysPastTerm = Math.max(
    0,
    Math.round((startOfTodayBogota.getTime() - loan.endDate.getTime()) / DAY_MS)
  );
  const isPastTerm = daysPastTerm >= 1;
  // Day 1..30 after the end date = period 1, day 31..60 = period 2, ...
  const periodsElapsed = isPastTerm ? Math.floor((daysPastTerm - 1) / TERM_CHARGE_PERIOD_DAYS) + 1 : 0;
  // First period not yet charged (a reversed period becomes chargeable again).
  const charged = new Set(activeTermPeriods);
  let nextPeriodNumber = 1;
  while (charged.has(nextPeriodNumber)) nextPeriodNumber += 1;
  const nextAvailableFrom = ymdOfBogotaMidnight(
    new Date(loan.endDate.getTime() + (1 + (nextPeriodNumber - 1) * TERM_CHARGE_PERIOD_DAYS) * DAY_MS)
  );

  const target =
    [...schedules]
      .filter((s) => s.status !== "PAID" && s.pendingAmount > 0)
      .sort((a, b) => a.installmentNumber - b.installmentNumber)[0] ?? null;

  const base = {
    isPastTerm,
    daysPastTerm,
    periodsElapsed,
    periodsCharged: activeTermPeriods.length,
    nextPeriodNumber,
    nextAvailableFrom,
    amount,
    targetScheduleId: target?.id ?? null
  };
  const no = (reason: string): TermChargeStatus => ({ ...base, available: false, reason });
  const [y, m, d] = nextAvailableFrom.split("-");
  const nextLabel = `${d}/${m}/${y}`;

  if (loan.status === "COMPLETED" || !target) return no("El préstamo no tiene saldo pendiente.");
  if (amount <= 0) return no("El préstamo no tiene interés para calcular el recargo.");
  if (!isPastTerm) return no(`El préstamo aún está dentro del plazo. Se habilita el ${nextLabel}.`);
  if (nextPeriodNumber > periodsElapsed) {
    return no(`El recargo de este periodo ya se aplicó. El siguiente se habilita el ${nextLabel}.`);
  }
  return { ...base, available: true, reason: null };
};
