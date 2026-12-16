// backend/src/modules/payments/service.ts
import { BusinessError } from "../../shared/business-error.js";
import type { Prisma } from "@prisma/client";
import { bogotaDayBoundsUtc, getBogotaTodayYmd } from "../../shared/bogota-day.js";
import { lockLoanRow } from "../loans/late-charges.service.js";
import { postCashMovement } from "../treasury/cash-book.service.js";
import { assertLoanAccessForActor } from "../../shared/loan-ownership.js";
import { sanitizePlainText } from "../../shared/sanitize.js";
import type { PaginationQuery } from "../../shared/pagination.schema.js";
import { prismaPaginationBounds } from "../../shared/pagination.schema.js";
import { prisma } from "../../shared/prisma.js";
import type { CreatePaymentInput, ReversePaymentInput } from "./schema.js";

interface PaymentView {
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
  registeredById: string;
  notes: string | null;
  reversedAt: Date | null;
  reversedById: string | null;
  reversalReason: string | null;
  createdAt: Date;
}

const decimalToNumber = (value: Prisma.Decimal): number => Number(value.toString());

const paymentInclude = {
  loan: {
    select: {
      clientId: true,
      client: { select: { name: true } }
    }
  }
} as const;

/** Row-level lock on an installment for the rest of the transaction (SELECT ... FOR UPDATE). */
const lockScheduleRow = async (tx: Prisma.TransactionClient, scheduleId: string): Promise<void> => {
  await tx.$queryRaw`SELECT id FROM "PaymentSchedule" WHERE id = ${scheduleId} FOR UPDATE`;
};

/** Capital and interest owed on an installment (interest includes manual late interest if applied). */
const scheduleDue = (schedule: {
  principalPortion: Prisma.Decimal;
  interestPortion: Prisma.Decimal;
  interestApplied: boolean;
  interestAmount: Prisma.Decimal;
}): { principalDue: number; interestDue: number } => {
  const manualInterest = schedule.interestApplied ? Math.round(decimalToNumber(schedule.interestAmount)) : 0;
  return {
    principalDue: Math.round(decimalToNumber(schedule.principalPortion)),
    interestDue: Math.round(decimalToNumber(schedule.interestPortion)) + manualInterest
  };
};

const mapPayment = (payment: {
  id: string;
  loanId: string;
  loan: {
    clientId: string;
    client: { name: string };
  };
  scheduleId: string | null;
  amount: Prisma.Decimal;
  capitalPaid: Prisma.Decimal;
  interestPaid: Prisma.Decimal;
  allocation: "CAPITAL" | "INTEREST" | "FULL" | null;
  method: "CASH" | "TRANSFER";
  status: "ACTIVE" | "REVERSED";
  registeredById: string;
  notes: string | null;
  reversedAt: Date | null;
  reversedById: string | null;
  reversalReason: string | null;
  createdAt: Date;
}): PaymentView => ({
  id: payment.id,
  loanId: payment.loanId,
  clientId: payment.loan.clientId,
  clientName: payment.loan.client.name,
  scheduleId: payment.scheduleId,
  amount: decimalToNumber(payment.amount),
  capitalPaid: decimalToNumber(payment.capitalPaid),
  interestPaid: decimalToNumber(payment.interestPaid),
  allocation: payment.allocation,
  method: payment.method,
  // Normalize so clients never see a missing/ambiguous status (breaks reverse UI).
  status: payment.status === "REVERSED" ? "REVERSED" : "ACTIVE",
  registeredById: payment.registeredById,
  notes: payment.notes,
  reversedAt: payment.reversedAt,
  reversedById: payment.reversedById,
  reversalReason: payment.reversalReason,
  createdAt: payment.createdAt
});

export const listPayments = async (
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null,
  pagination: PaginationQuery | null
): Promise<{ data: PaymentView[]; total: number; page: number; limit: number }> => {
  const isSuper = actorRoles.includes("SUPER_ADMIN");
  const isAdmin = actorRoles.includes("ADMIN") && !isSuper;
  const where = isSuper
    ? {}
    : isAdmin
      ? actorBusinessId
        ? { loan: { route: { businessId: actorBusinessId } } }
        : { id: { in: [] } }
      : actorRoles.includes("ROUTE_MANAGER")
        ? { loan: { route: { managerId: actorId } } }
        : { loan: { clientId: actorId } };

  const include = {
    loan: {
      select: {
        clientId: true,
        client: { select: { name: true } }
      }
    }
  };

  const total = await prisma.payment.count({ where });

  if (!pagination) {
    const payments = await prisma.payment.findMany({
      where,
      include,
      orderBy: { createdAt: "desc" }
    });
    const data = payments.map(mapPayment);
    return { data, total, page: 1, limit: total };
  }

  const { skip, take, page } = prismaPaginationBounds(total, pagination.page, pagination.limit);
  const payments = await prisma.payment.findMany({
    where,
    include,
    orderBy: { createdAt: "desc" },
    skip,
    take
  });
  return { data: payments.map(mapPayment), total, page, limit: pagination.limit };
};

export const createPayment = async (
  input: CreatePaymentInput,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<PaymentView> => {
  const canRegister = actorRoles.includes("ADMIN") || actorRoles.includes("SUPER_ADMIN") || actorRoles.includes("ROUTE_MANAGER");
  if (!canRegister) {
    throw new BusinessError("You do not have permission to register payments.");
  }

  await assertLoanAccessForActor(input.loanId, actorId, actorRoles, actorBusinessId);

  const notes = sanitizePlainText(input.notes);

  const payment = await prisma.$transaction(async (tx) => {
    // Serialize concurrent payments on the same installment: without this row lock two
    // collectors (or a double tap + retry with a new key) read the same paid totals and
    // the second write silently overwrites the first, losing money from the ledger.
    // Lock order everywhere: loan row, then installment row (avoids deadlocks with late charges).
    await lockLoanRow(tx, input.loanId);
    await lockScheduleRow(tx, input.scheduleId);

    const schedule = await tx.paymentSchedule.findUnique({
      where: { id: input.scheduleId },
      include: { loan: { select: { status: true, routeId: true } } }
    });

    if (!schedule || schedule.loanId !== input.loanId) {
      throw new BusinessError("Schedule not found for this loan.");
    }
    if (schedule.loan.status === "COMPLETED") {
      throw new BusinessError("Este préstamo ya está pagado por completo.", 409);
    }

    // Money handled as integers; round Decimal->number to avoid representation drift.
    // Each installment has two buckets: capital (principalPortion) and interest
    // (baked-in interestPortion + manual late interest if applied). The operator
    // chooses which bucket the payment goes to; the installment is only PAID when
    // BOTH buckets are fully covered.
    const { principalDue, interestDue } = scheduleDue(schedule);

    const currentPaidCapital = Math.round(decimalToNumber(schedule.paidCapital));
    const currentPaidInterest = Math.round(decimalToNumber(schedule.paidInterest));

    const outstandingCapital = Math.max(principalDue - currentPaidCapital, 0);
    const outstandingInterest = Math.max(interestDue - currentPaidInterest, 0);
    const outstandingTotal = outstandingCapital + outstandingInterest;

    if (outstandingTotal <= 0) {
      throw new BusinessError("Esta cuota ya está pagada por completo.", 409);
    }

    // Resolve how much of this payment goes to each bucket.
    let toInterest = 0;
    let toCapital = 0;

    if (input.allocation === "INTEREST") {
      if (input.amount > outstandingInterest) {
        throw new BusinessError("El abono supera el interés pendiente de esta cuota.");
      }
      toInterest = input.amount;
    } else if (input.allocation === "CAPITAL") {
      if (input.amount > outstandingCapital) {
        throw new BusinessError("El abono supera el capital pendiente de esta cuota.");
      }
      toCapital = input.amount;
    } else {
      // FULL: pay interest first, then capital, capped at this installment's total.
      if (input.amount > outstandingTotal) {
        throw new BusinessError("El abono supera el total pendiente de esta cuota.");
      }
      toInterest = Math.min(input.amount, outstandingInterest);
      toCapital = input.amount - toInterest;
    }

    const nextPaidCapital = currentPaidCapital + toCapital;
    const nextPaidInterest = currentPaidInterest + toInterest;
    const nextPaidAmount = nextPaidCapital + nextPaidInterest;
    const isPaid = nextPaidCapital >= principalDue && nextPaidInterest >= interestDue;

    await tx.paymentSchedule.update({
      where: { id: schedule.id },
      data: {
        paidCapital: nextPaidCapital,
        paidInterest: nextPaidInterest,
        paidAmount: nextPaidAmount,
        // A partial payment on an overdue installment keeps it OVERDUE: it is still late.
        status: isPaid ? "PAID" : schedule.status === "OVERDUE" ? "OVERDUE" : "PARTIAL",
        paidAt: isPaid ? new Date() : null
      }
    });

    const createdPayment = await tx.payment.create({
      data: {
        loanId: input.loanId,
        scheduleId: schedule.id,
        amount: input.amount,
        capitalPaid: toCapital,
        interestPaid: toInterest,
        allocation: input.allocation,
        method: input.method,
        status: "ACTIVE",
        notes,
        registeredById: actorId
      },
      include: paymentInclude
    });

    // Cash collected enters the route's cash book; transfers go to the business account.
    if (input.method === "CASH") {
      await postCashMovement(tx, {
        routeId: schedule.loan.routeId,
        kind: "PAYMENT_COLLECTION",
        amount: input.amount,
        // No loanId here: CashMovement is unique on (kind, loanId), which allows only one
        // movement per loan for a kind. A loan has many payments; paymentId identifies them.
        paymentId: createdPayment.id,
        createdById: actorId
      });
    }

    // If all installments of the loan are now PAID, mark the loan as COMPLETED.
    const nonPaidSchedulesCount = await tx.paymentSchedule.count({
      where: { loanId: input.loanId, status: { not: "PAID" } }
    });

    if (nonPaidSchedulesCount === 0) {
      await tx.loan.update({
        where: { id: input.loanId },
        data: { status: "COMPLETED" }
      });
    }

    return createdPayment;
  });

  return mapPayment(payment);
};

export const listPaymentsByLoan = async (
  loanId: string,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null,
  pagination: PaginationQuery | null
): Promise<{ data: PaymentView[]; total: number; page: number; limit: number }> => {
  await assertLoanAccessForActor(loanId, actorId, actorRoles, actorBusinessId);
  const where = { loanId };
  const include = {
    loan: {
      select: {
        clientId: true,
        client: { select: { name: true } }
      }
    }
  };

  const total = await prisma.payment.count({ where });

  if (!pagination) {
    const payments = await prisma.payment.findMany({
      where,
      include,
      orderBy: { createdAt: "desc" }
    });
    const data = payments.map(mapPayment);
    return { data, total, page: 1, limit: total };
  }

  const { skip, take, page } = prismaPaginationBounds(total, pagination.page, pagination.limit);
  const payments = await prisma.payment.findMany({
    where,
    include,
    orderBy: { createdAt: "desc" },
    skip,
    take
  });
  return { data: payments.map(mapPayment), total, page, limit: pagination.limit };
};

export const reversePayment = async (
  paymentId: string,
  input: ReversePaymentInput,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<PaymentView> => {
  const isPrivileged = actorRoles.includes("ADMIN") || actorRoles.includes("SUPER_ADMIN");
  if (!isPrivileged) {
    throw new BusinessError("You do not have permission to reverse payments.");
  }

  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    include: {
      loan: {
        select: {
          clientId: true,
          client: { select: { name: true } }
        }
      }
    }
  });

  if (!payment) {
    throw new BusinessError("Payment not found.");
  }

  await assertLoanAccessForActor(payment.loanId, actorId, actorRoles, actorBusinessId);
  if (payment.status === "REVERSED") {
    throw new BusinessError("Payment is already reversed.");
  }
  if (!payment.scheduleId) {
    throw new BusinessError("Only installment-linked payments can be reversed.");
  }

  const reversed = await prisma.$transaction(async (tx) => {
    await lockLoanRow(tx, payment.loanId);
    await lockScheduleRow(tx, payment.scheduleId!);

    // Re-read inside the lock: a concurrent reversal of the same payment must fail.
    const fresh = await tx.payment.findUnique({ where: { id: payment.id }, select: { status: true } });
    if (!fresh || fresh.status === "REVERSED") {
      throw new BusinessError("Payment is already reversed.");
    }

    const schedule = await tx.paymentSchedule.findUnique({
      where: { id: payment.scheduleId! },
      include: { loan: { select: { status: true } } }
    });
    if (!schedule) {
      throw new BusinessError("Schedule not found.");
    }

    const paymentAmount = Math.round(decimalToNumber(payment.amount));
    const { principalDue, interestDue } = scheduleDue(schedule);

    const currentPaidCapital = Math.round(decimalToNumber(schedule.paidCapital));
    const currentPaidInterest = Math.round(decimalToNumber(schedule.paidInterest));

    // Use the payment's recorded bucket split when available; legacy payments
    // (created before the split) reduce interest first to keep buckets consistent.
    let reduceCapital = Math.round(decimalToNumber(payment.capitalPaid));
    let reduceInterest = Math.round(decimalToNumber(payment.interestPaid));
    if (reduceCapital + reduceInterest === 0 && paymentAmount > 0) {
      reduceInterest = Math.min(paymentAmount, currentPaidInterest);
      reduceCapital = paymentAmount - reduceInterest;
    }

    const nextPaidCapital = Math.max(0, currentPaidCapital - reduceCapital);
    const nextPaidInterest = Math.max(0, currentPaidInterest - reduceInterest);
    const nextPaid = nextPaidCapital + nextPaidInterest;
    const isPaid = nextPaidCapital >= principalDue && nextPaidInterest >= interestDue;
    // Once the due day has passed, an unpaid installment is OVERDUE again (not PENDING).
    const isPastDue = schedule.dueDate.getTime() < bogotaDayBoundsUtc(getBogotaTodayYmd()).start.getTime();
    const nextStatus: "PENDING" | "PAID" | "OVERDUE" | "PARTIAL" = isPaid
      ? "PAID"
      : isPastDue
        ? "OVERDUE"
        : nextPaid > 0
          ? "PARTIAL"
          : "PENDING";

    await tx.paymentSchedule.update({
      where: { id: schedule.id },
      data: {
        paidCapital: nextPaidCapital,
        paidInterest: nextPaidInterest,
        paidAmount: nextPaid,
        status: nextStatus,
        paidAt: nextStatus === "PAID" ? schedule.paidAt ?? new Date() : null
      }
    });

    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: "REVERSED",
        reversedAt: new Date(),
        reversedById: actorId,
        reversalReason: sanitizePlainText(input.reason) ?? input.reason ?? null
      },
      include: paymentInclude
    });

    // Take the reversed cash out of the route's book (only if its collection was booked).
    const collection = await tx.cashMovement.findUnique({
      where: { kind_paymentId: { kind: "PAYMENT_COLLECTION", paymentId: payment.id } }
    });
    if (collection) {
      await postCashMovement(tx, {
        routeId: collection.routeId,
        kind: "PAYMENT_REVERSAL",
        amount: -Math.round(Number(collection.amount.toString())),
        paymentId: payment.id,
        createdById: actorId,
        description: sanitizePlainText(input.reason) ?? null
      });
    }

    // Only a COMPLETED loan reopens to ACTIVE. DEFAULTED / RESTRUCTURED are manual
    // admin decisions and must not be silently undone by a reversal.
    if (schedule.loan.status === "COMPLETED" && nextStatus !== "PAID") {
      await tx.loan.update({
        where: { id: payment.loanId },
        data: { status: "ACTIVE" }
      });
    }

    return updatedPayment;
  });

  return mapPayment(reversed);
};
