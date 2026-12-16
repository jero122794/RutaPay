// backend/src/modules/loans/late-charges.service.ts
import type { LateChargeType, Prisma } from "@prisma/client";
import { bogotaDayBoundsUtc, bogotaYmdFromUtcDate, getBogotaTodayYmd } from "../../shared/bogota-day.js";
import { BusinessError } from "../../shared/business-error.js";
import {
  checkInstallmentLateCharge,
  computeTermChargeStatus,
  TERM_CHARGE_PERIOD_DAYS,
  type RuleLoan,
  type RuleSchedule,
  type TermChargeStatus
} from "../../shared/late-charge-rules.js";
import { assertLoanAccessForActor } from "../../shared/loan-ownership.js";
import { prisma } from "../../shared/prisma.js";
import { sanitizePlainText } from "../../shared/sanitize.js";

const n = (value: Prisma.Decimal): number => Math.round(Number(value.toString()));

const startOfTodayBogota = (): Date => bogotaDayBoundsUtc(getBogotaTodayYmd()).start;

type Tx = Prisma.TransactionClient;

/** Serializes every balance change of a loan (payments, charges, reversals) for the transaction. */
export const lockLoanRow = async (tx: Tx, loanId: string): Promise<void> => {
  await tx.$queryRaw`SELECT id FROM "Loan" WHERE id = ${loanId} FOR UPDATE`;
};

type ScheduleRow = Prisma.PaymentScheduleGetPayload<Record<string, never>>;

const pendingOf = (s: ScheduleRow): { pendingCapital: number; pendingInterest: number; pendingAmount: number } => {
  const interestDue = n(s.interestPortion) + (s.interestApplied ? n(s.interestAmount) : 0);
  const pendingCapital = Math.max(n(s.principalPortion) - n(s.paidCapital), 0);
  const pendingInterest = Math.max(interestDue - n(s.paidInterest), 0);
  return { pendingCapital, pendingInterest, pendingAmount: pendingCapital + pendingInterest };
};

const toRuleSchedule = (s: ScheduleRow): RuleSchedule => ({
  id: s.id,
  installmentNumber: s.installmentNumber,
  dueDate: s.dueDate,
  status: s.status,
  pendingAmount: pendingOf(s).pendingAmount
});

const toRuleLoan = (loan: {
  status: RuleLoan["status"];
  totalInterest: Prisma.Decimal;
  installmentCount: number;
  endDate: Date;
}): RuleLoan => ({
  status: loan.status,
  totalInterest: n(loan.totalInterest),
  installmentCount: loan.installmentCount,
  endDate: loan.endDate
});

const assertCanApply = (roles: string[]): void => {
  if (!roles.some((r) => r === "ADMIN" || r === "SUPER_ADMIN" || r === "ROUTE_MANAGER")) {
    throw new BusinessError("You do not have permission to apply late charges.", 403);
  }
};

/** Adds `delta` (can be negative) to the installment's charged interest and fixes its status. */
const adjustScheduleCharge = async (
  tx: Tx,
  schedule: ScheduleRow,
  delta: number,
  actorId: string
): Promise<void> => {
  const nextAmount = Math.max(n(schedule.interestAmount) * (schedule.interestApplied ? 1 : 0) + delta, 0);
  const interestDue = n(schedule.interestPortion) + nextAmount;
  const isPaid = n(schedule.paidCapital) >= n(schedule.principalPortion) && n(schedule.paidInterest) >= interestDue;
  const isPastDue = schedule.dueDate.getTime() < startOfTodayBogota().getTime();
  const paid = n(schedule.paidAmount);
  const status = isPaid ? "PAID" : isPastDue ? "OVERDUE" : paid > 0 ? "PARTIAL" : "PENDING";

  await tx.paymentSchedule.update({
    where: { id: schedule.id },
    data: {
      interestApplied: nextAmount > 0,
      interestAmount: nextAmount,
      ...(delta > 0 ? { interestAppliedAt: new Date(), interestAppliedById: actorId } : {}),
      status,
      paidAt: isPaid ? schedule.paidAt ?? new Date() : null
    }
  });
};

const syncLoanCompletion = async (tx: Tx, loanId: string): Promise<void> => {
  const loan = await tx.loan.findUniqueOrThrow({ where: { id: loanId }, select: { status: true } });
  const open = await tx.paymentSchedule.count({ where: { loanId, status: { not: "PAID" } } });
  if (open === 0 && loan.status !== "COMPLETED") {
    await tx.loan.update({ where: { id: loanId }, data: { status: "COMPLETED" } });
  } else if (open > 0 && loan.status === "COMPLETED") {
    await tx.loan.update({ where: { id: loanId }, data: { status: "ACTIVE" } });
  }
};

export interface LateChargeView {
  id: string;
  scheduleId: string;
  installmentNumber: number;
  type: LateChargeType;
  periodNumber: number | null;
  amount: number;
  status: "ACTIVE" | "REVERSED";
  appliedAt: Date;
  appliedByName: string | null;
  reversedAt: Date | null;
  reversedByName: string | null;
  reversalReason: string | null;
}

export interface LateChargesOverview {
  charges: LateChargeView[];
  term: TermChargeStatus & { periodDays: number; endDate: string };
}

export const getLateChargesOverview = async (
  loanId: string,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<LateChargesOverview> => {
  const loan = await assertLoanAccessForActor(loanId, actorId, actorRoles, actorBusinessId);
  const [schedules, charges] = await Promise.all([
    prisma.paymentSchedule.findMany({ where: { loanId } }),
    prisma.lateCharge.findMany({
      where: { loanId },
      orderBy: { appliedAt: "desc" },
      include: { schedule: { select: { installmentNumber: true } } }
    })
  ]);
  const userIds = [
    ...new Set(charges.flatMap((c) => [c.appliedById, c.reversedById]).filter((x): x is string => Boolean(x)))
  ];
  const users = userIds.length
    ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
    : [];
  const nameOf = (id: string | null): string | null => (id ? users.find((u) => u.id === id)?.name ?? null : null);

  const activeTerm = charges
    .filter((c) => c.type === "TERM_OVERDUE" && c.status === "ACTIVE")
    .map((c) => c.periodNumber ?? 1);
  const term = computeTermChargeStatus(toRuleLoan(loan), schedules.map(toRuleSchedule), activeTerm, startOfTodayBogota());

  return {
    charges: charges.map((c) => ({
      id: c.id,
      scheduleId: c.scheduleId,
      installmentNumber: c.schedule.installmentNumber,
      type: c.type,
      periodNumber: c.periodNumber,
      amount: n(c.amount),
      status: c.status,
      appliedAt: c.appliedAt,
      appliedByName: nameOf(c.appliedById),
      reversedAt: c.reversedAt,
      reversedByName: nameOf(c.reversedById),
      reversalReason: c.reversalReason
    })),
    term: { ...term, periodDays: TERM_CHARGE_PERIOD_DAYS, endDate: bogotaYmdFromUtcDate(loan.endDate) }
  };
};

/** Per-installment eligibility for the schedule view (E1). */
export const installmentChargeEligibility = async (
  loanId: string,
  schedules: ScheduleRow[]
): Promise<Map<string, { eligible: boolean; amount: number; reason: string | null }>> => {
  const [loan, activeInstallmentCharges] = await Promise.all([
    prisma.loan.findUniqueOrThrow({
      where: { id: loanId },
      select: { status: true, totalInterest: true, installmentCount: true, endDate: true }
    }),
    prisma.lateCharge.findMany({
      where: { loanId, type: "INSTALLMENT_LATE", status: "ACTIVE" },
      select: { scheduleId: true }
    })
  ]);
  const charged = new Set(activeInstallmentCharges.map((c) => c.scheduleId));
  const today = startOfTodayBogota();
  const ruleLoan = toRuleLoan(loan);
  return new Map(
    schedules.map((s) => [s.id, checkInstallmentLateCharge(ruleLoan, toRuleSchedule(s), charged.has(s.id), today)])
  );
};

export const applyInstallmentLateCharge = async (
  loanId: string,
  scheduleId: string,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<LateChargeView> => {
  assertCanApply(actorRoles);
  await assertLoanAccessForActor(loanId, actorId, actorRoles, actorBusinessId);

  const created = await prisma.$transaction(async (tx) => {
    await lockLoanRow(tx, loanId);
    const loan = await tx.loan.findUniqueOrThrow({ where: { id: loanId } });
    const schedule = await tx.paymentSchedule.findUnique({ where: { id: scheduleId } });
    if (!schedule || schedule.loanId !== loanId) {
      throw new BusinessError("Schedule not found for this loan.");
    }
    const existing = await tx.lateCharge.count({
      where: { scheduleId, type: "INSTALLMENT_LATE", status: "ACTIVE" }
    });
    const check = checkInstallmentLateCharge(toRuleLoan(loan), toRuleSchedule(schedule), existing > 0, startOfTodayBogota());
    if (!check.eligible) {
      throw new BusinessError(check.reason ?? "No se puede aplicar el recargo.", 409);
    }

    const charge = await tx.lateCharge.create({
      data: { loanId, scheduleId, type: "INSTALLMENT_LATE", amount: check.amount, appliedById: actorId }
    });
    await adjustScheduleCharge(tx, schedule, check.amount, actorId);
    return charge;
  });

  return (await getLateChargesOverview(loanId, actorId, actorRoles, actorBusinessId)).charges.find(
    (c) => c.id === created.id
  )!;
};

export const applyTermLateCharge = async (
  loanId: string,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<LateChargeView> => {
  assertCanApply(actorRoles);
  await assertLoanAccessForActor(loanId, actorId, actorRoles, actorBusinessId);

  const created = await prisma.$transaction(async (tx) => {
    await lockLoanRow(tx, loanId);
    const loan = await tx.loan.findUniqueOrThrow({ where: { id: loanId } });
    const [schedules, activeTerm] = await Promise.all([
      tx.paymentSchedule.findMany({ where: { loanId } }),
      tx.lateCharge.findMany({
        where: { loanId, type: "TERM_OVERDUE", status: "ACTIVE" },
        select: { periodNumber: true }
      })
    ]);
    const status = computeTermChargeStatus(
      toRuleLoan(loan),
      schedules.map(toRuleSchedule),
      activeTerm.map((c) => c.periodNumber ?? 1),
      startOfTodayBogota()
    );
    const target = schedules.find((s) => s.id === status.targetScheduleId);
    if (!status.available || !target) {
      throw new BusinessError(status.reason ?? "No se puede aplicar el recargo por plazo vencido.", 409);
    }

    const charge = await tx.lateCharge.create({
      data: {
        loanId,
        scheduleId: target.id,
        type: "TERM_OVERDUE",
        periodNumber: status.nextPeriodNumber,
        amount: status.amount,
        appliedById: actorId
      }
    });
    await adjustScheduleCharge(tx, target, status.amount, actorId);
    return charge;
  });

  return (await getLateChargesOverview(loanId, actorId, actorRoles, actorBusinessId)).charges.find(
    (c) => c.id === created.id
  )!;
};

export const reverseLateCharge = async (
  loanId: string,
  chargeId: string,
  reason: string,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<LateChargeView> => {
  if (!actorRoles.some((r) => r === "ADMIN" || r === "SUPER_ADMIN")) {
    throw new BusinessError("Only administrators can reverse late charges.", 403);
  }
  await assertLoanAccessForActor(loanId, actorId, actorRoles, actorBusinessId);
  const cleanReason = sanitizePlainText(reason) ?? "";
  if (cleanReason.trim().length === 0) {
    throw new BusinessError("Indica el motivo de la anulación.");
  }

  await prisma.$transaction(async (tx) => {
    await lockLoanRow(tx, loanId);
    const charge = await tx.lateCharge.findUnique({ where: { id: chargeId } });
    if (!charge || charge.loanId !== loanId) {
      throw new BusinessError("Late charge not found.");
    }
    if (charge.status === "REVERSED") {
      throw new BusinessError("Este recargo ya fue anulado.", 409);
    }
    const schedule = await tx.paymentSchedule.findUniqueOrThrow({ where: { id: charge.scheduleId } });
    const amount = n(charge.amount);
    // Only an unpaid charge can be removed: otherwise interest already collected would
    // exceed what is owed. Reverse the payments first.
    if (pendingOf(schedule).pendingInterest < amount) {
      throw new BusinessError(
        "Este recargo ya fue pagado total o parcialmente. Anula primero los pagos de la cuota.",
        409
      );
    }

    await tx.lateCharge.update({
      where: { id: chargeId },
      data: { status: "REVERSED", reversedAt: new Date(), reversedById: actorId, reversalReason: cleanReason }
    });
    await adjustScheduleCharge(tx, schedule, -amount, actorId);
    await syncLoanCompletion(tx, loanId);
  });

  return (await getLateChargesOverview(loanId, actorId, actorRoles, actorBusinessId)).charges.find(
    (c) => c.id === chargeId
  )!;
};
