// backend/src/modules/loans/service.ts
import { BusinessError } from "../../shared/business-error.js";
import type { LoanStatus, Prisma } from "@prisma/client";
import { calculateLoan } from "../../shared/loan-calculator.js";
import { installmentInterestPortionCOP, interestSharePerInstallmentCOP } from "../../shared/late-penalty.js";
import { assertLoanAccessForActor, loanRowWithoutRoute } from "../../shared/loan-ownership.js";
import type { PaginationQuery } from "../../shared/pagination.schema.js";
import { prismaPaginationBounds } from "../../shared/pagination.schema.js";
import { prisma } from "../../shared/prisma.js";
import type {
  CalculateLoanInput,
  CreateLoanInput,
  UpdateLoanStatusInput,
  UpdateLoanTermsInput
} from "./schema.js";

interface LoanView {
  id: string;
  routeId: string;
  clientId: string;
  clientName: string;
  managerId: string;
  principal: number;
  interestRate: number;
  termDays: number;
  frequency: "DAILY" | "WEEKLY" | "BIWEEKLY" | "MONTHLY";
  installmentCount: number;
  installmentAmount: number;
  totalAmount: number;
  totalInterest: number;
  status: LoanStatus;
  startDate: Date;
  endDate: Date;
  createdAt: Date;
  updatedAt: Date;
}

interface ScheduleView {
  id: string;
  installmentNumber: number;
  dueDate: Date;
  amount: number;
  interestApplied: boolean;
  interestAmount: number;
  principalPortion: number;
  interestPortion: number;
  paidCapital: number;
  paidInterest: number;
  pendingCapital: number;
  pendingInterest: number;
  latePenalty: number;
  totalDue: number;
  pendingAmount: number;
  paidAmount: number;
  status: "PENDING" | "PAID" | "OVERDUE" | "PARTIAL";
  paidAt: Date | null;
}

const decimalToNumber = (value: Prisma.Decimal): number => Number(value.toString());

const mapLoan = (loan: {
  id: string;
  routeId: string;
  clientId: string;
  client: { name: string } | null;
  managerId: string;
  principal: Prisma.Decimal;
  interestRate: Prisma.Decimal;
  termDays: number;
  frequency: "DAILY" | "WEEKLY" | "BIWEEKLY" | "MONTHLY";
  installmentCount: number;
  installmentAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
  totalInterest: Prisma.Decimal;
  status: LoanStatus;
  startDate: Date;
  endDate: Date;
  createdAt: Date;
  updatedAt: Date;
}): LoanView => ({
  id: loan.id,
  routeId: loan.routeId,
  clientId: loan.clientId,
  clientName: loan.client?.name ?? "-",
  managerId: loan.managerId,
  principal: decimalToNumber(loan.principal),
  interestRate: decimalToNumber(loan.interestRate),
  termDays: loan.termDays,
  frequency: loan.frequency,
  installmentCount: loan.installmentCount,
  installmentAmount: decimalToNumber(loan.installmentAmount),
  totalAmount: decimalToNumber(loan.totalAmount),
  totalInterest: decimalToNumber(loan.totalInterest),
  status: loan.status,
  startDate: loan.startDate,
  endDate: loan.endDate,
  createdAt: loan.createdAt,
  updatedAt: loan.updatedAt
});

const frequencyDays: Record<"DAILY" | "WEEKLY" | "BIWEEKLY" | "MONTHLY", number> = {
  DAILY: 1,
  WEEKLY: 7,
  BIWEEKLY: 15,
  MONTHLY: 30
};

export const listLoans = async (
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null,
  pagination: PaginationQuery | null,
  q: string
): Promise<{ data: LoanView[]; total: number; page: number; limit: number }> => {
  const isSuper = actorRoles.includes("SUPER_ADMIN");
  const isAdmin = actorRoles.includes("ADMIN") && !isSuper;
  let where: Prisma.LoanWhereInput;
  if (isSuper) {
    where = {};
  } else if (isAdmin) {
    where = actorBusinessId
      ? { route: { businessId: actorBusinessId } }
      : { id: { in: [] } };
  } else if (actorRoles.includes("ROUTE_MANAGER")) {
    where = { managerId: actorId };
  } else {
    where = { clientId: actorId };
  }

  const term = q.trim();
  if (term.length >= 1) {
    where = {
      AND: [
        where,
        {
          OR: [
            { id: { contains: term, mode: "insensitive" } },
            { clientId: { contains: term, mode: "insensitive" } },
            { client: { name: { contains: term, mode: "insensitive" } } },
            { client: { documentId: { contains: term, mode: "insensitive" } } },
            { client: { email: { contains: term, mode: "insensitive" } } }
          ]
        }
      ]
    };
  }

  const total = await prisma.loan.count({ where });

  if (!pagination) {
    const loans = await prisma.loan.findMany({
      where,
      include: { client: { select: { name: true } } },
      orderBy: { createdAt: "desc" }
    });
    return { data: loans.map(mapLoan), total, page: 1, limit: total };
  }

  const { skip, take, page } = prismaPaginationBounds(total, pagination.page, pagination.limit);
  const loans = await prisma.loan.findMany({
    where,
    include: { client: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    skip,
    take
  });
  return { data: loans.map(mapLoan), total, page, limit: pagination.limit };
};

export const calculateLoanPreview = (input: CalculateLoanInput) => {
  return calculateLoan({
    principal: input.principal,
    interestRate: input.interestRate / 100,
    installmentCount: input.installmentCount,
    frequency: input.frequency,
    startDate: input.startDate,
    excludeWeekends: input.excludeWeekends ?? false
  });
};

export const createLoan = async (
  input: CreateLoanInput,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<LoanView> => {
  const route = await prisma.route.findUnique({ where: { id: input.routeId } });
  if (!route) {
    throw new BusinessError("Route not found.");
  }

  const isSuper = actorRoles.includes("SUPER_ADMIN");
  const isAdmin = actorRoles.includes("ADMIN") && !isSuper;
  const isPrivileged = isSuper || isAdmin;
  const managerId = isPrivileged ? input.managerId ?? route.managerId : actorId;

  if (isAdmin) {
    if (!actorBusinessId || route.businessId !== actorBusinessId) {
      throw new BusinessError("You do not have access to this route.");
    }
  } else if (!isSuper && route.managerId !== actorId) {
    throw new BusinessError("You do not have access to this route.");
  }

  const routeClient = await prisma.routeClient.findUnique({
    where: {
      routeId_clientId: {
        routeId: input.routeId,
        clientId: input.clientId
      }
    }
  });

  if (!routeClient) {
    throw new BusinessError("Client is not assigned to this route.");
  }

  const preview = calculateLoanPreview({
    principal: input.principal,
    interestRate: input.interestRate,
    installmentCount: input.installmentCount,
    frequency: input.frequency,
    startDate: input.startDate,
    excludeWeekends: input.excludeWeekends ?? false
  });

  const termDays = Math.max(
    1,
    Math.round((preview.endDate.getTime() - input.startDate.getTime()) / (24 * 60 * 60 * 1000))
  );

  const createdLoan = await prisma.$transaction(async (tx) => {
    const loan = await tx.loan.create({
      data: {
        routeId: input.routeId,
        clientId: input.clientId,
        managerId,
        principal: input.principal,
        interestRate: input.interestRate / 100,
        termDays,
        frequency: input.frequency,
        installmentCount: input.installmentCount,
        installmentAmount: preview.installmentAmount,
        totalAmount: preview.totalAmount,
        totalInterest: preview.totalInterest,
        startDate: input.startDate,
        endDate: preview.endDate
      }
    });

    await tx.paymentSchedule.createMany({
      data: preview.schedule.map((item) => {
        const interestPortion = installmentInterestPortionCOP(
          preview.totalInterest,
          preview.schedule.length,
          item.installmentNumber
        );
        return {
          loanId: loan.id,
          installmentNumber: item.installmentNumber,
          dueDate: item.dueDate,
          amount: item.amount,
          interestPortion,
          principalPortion: Math.max(item.amount - interestPortion, 0),
          status: "PENDING" as const
        };
      })
    });

    return loan;
  });

  const loanWithClient = await prisma.loan.findUnique({
    where: { id: createdLoan.id },
    include: { client: { select: { name: true } } }
  });
  if (!loanWithClient) {
    throw new BusinessError("Loan not found after creation.");
  }
  return mapLoan(loanWithClient);
};

export const getLoanById = async (
  id: string,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<LoanView> => {
  const loan = await assertLoanAccessForActor(id, actorId, actorRoles, actorBusinessId);
  const row = loanRowWithoutRoute(loan);
  const client = await prisma.user.findUnique({ where: { id: row.clientId }, select: { name: true } });
  return mapLoan({ ...row, client });
};

export const updateLoanStatus = async (
  id: string,
  input: UpdateLoanStatusInput,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<LoanView> => {
  await assertLoanAccessForActor(id, actorId, actorRoles, actorBusinessId);
  const isAdmin =
    actorRoles.includes("ADMIN") || actorRoles.includes("SUPER_ADMIN");
  if (!isAdmin) {
    throw new BusinessError("Only administrators can change loan status.");
  }
  const updated = await prisma.loan.update({
    where: { id },
    data: { status: input.status }
  });
  const client = await prisma.user.findUnique({ where: { id: updated.clientId }, select: { name: true } });
  return mapLoan({ ...updated, client });
};

export const deleteLoan = async (
  id: string,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<void> => {
  const isAdminOnly = actorRoles.includes("ADMIN") || actorRoles.includes("SUPER_ADMIN");
  if (!isAdminOnly) {
    throw new BusinessError("Only administrators can delete loans.");
  }

  await assertLoanAccessForActor(id, actorId, actorRoles, actorBusinessId);

  const paymentCount = await prisma.payment.count({ where: { loanId: id } });
  if (paymentCount > 0) {
    throw new BusinessError("Cannot delete a loan that has registered payments.");
  }

  await prisma.$transaction(async (tx) => {
    await tx.paymentSchedule.deleteMany({ where: { loanId: id } });
    await tx.loan.delete({ where: { id } });
  });
};

export const updateLoanTerms = async (
  id: string,
  input: UpdateLoanTermsInput,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<LoanView> => {
  const isAdminOnly = actorRoles.includes("ADMIN") || actorRoles.includes("SUPER_ADMIN");
  if (!isAdminOnly) {
    throw new BusinessError("Only administrators can update loan terms.");
  }

  const loan = await assertLoanAccessForActor(id, actorId, actorRoles, actorBusinessId);
  const row = loanRowWithoutRoute(loan);

  if (row.status !== "ACTIVE") {
    throw new BusinessError("Only ACTIVE loans can have terms corrected.");
  }

  const [paymentCount, schedules] = await Promise.all([
    prisma.payment.count({ where: { loanId: id } }),
    prisma.paymentSchedule.findMany({ where: { loanId: id } })
  ]);

  if (paymentCount > 0) {
    throw new BusinessError("Cannot correct terms after payments have been registered.");
  }

  const hasCollected = schedules.some(
    (s) => decimalToNumber(s.paidAmount) > 0 || s.status === "PAID" || s.status === "PARTIAL"
  );
  if (hasCollected) {
    throw new BusinessError("Cannot correct terms after installments have been collected.");
  }

  const principal = decimalToNumber(row.principal);
  const interestPercent = input.interestRate;
  const nextInstallmentCount = input.installmentCount ?? row.installmentCount;

  const preview = calculateLoanPreview({
    principal,
    interestRate: interestPercent,
    installmentCount: nextInstallmentCount,
    frequency: input.frequency,
    startDate: row.startDate,
    excludeWeekends: false
  });

  const termDays = Math.max(
    1,
    Math.round((preview.endDate.getTime() - row.startDate.getTime()) / (24 * 60 * 60 * 1000))
  );

  const updated = await prisma.$transaction(async (tx) => {
    await tx.paymentSchedule.deleteMany({ where: { loanId: id } });

    const next = await tx.loan.update({
      where: { id },
      data: {
        interestRate: interestPercent / 100,
        frequency: input.frequency,
        installmentCount: nextInstallmentCount,
        termDays,
        installmentAmount: preview.installmentAmount,
        totalAmount: preview.totalAmount,
        totalInterest: preview.totalInterest,
        endDate: preview.endDate
      }
    });

    await tx.paymentSchedule.createMany({
      data: preview.schedule.map((item) => {
        const interestPortion = installmentInterestPortionCOP(
          preview.totalInterest,
          preview.schedule.length,
          item.installmentNumber
        );
        return {
          loanId: id,
          installmentNumber: item.installmentNumber,
          dueDate: item.dueDate,
          amount: item.amount,
          interestPortion,
          principalPortion: Math.max(item.amount - interestPortion, 0),
          status: "PENDING" as const
        };
      })
    });

    return next;
  });

  const client = await prisma.user.findUnique({ where: { id: updated.clientId }, select: { name: true } });
  return mapLoan({ ...updated, client });
};

export const getLoanSchedule = async (
  loanId: string,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<ScheduleView[]> => {
  await assertLoanAccessForActor(loanId, actorId, actorRoles, actorBusinessId);

  const schedule = await prisma.paymentSchedule.findMany({
    where: { loanId },
    orderBy: { installmentNumber: "asc" }
  });

  return schedule.map((item) => {
    const amount = decimalToNumber(item.amount);
    // Manual late interest (mora) charged on top of the baked-in interest portion.
    const manualInterest = item.interestApplied ? Math.round(decimalToNumber(item.interestAmount)) : 0;
    const principalPortion = Math.round(decimalToNumber(item.principalPortion));
    // Interest the borrower owes for this installment = baked-in portion + manual mora.
    const interestPortion = Math.round(decimalToNumber(item.interestPortion)) + manualInterest;
    const paidAmount = decimalToNumber(item.paidAmount);
    const paidCapital = decimalToNumber(item.paidCapital);
    const paidInterest = decimalToNumber(item.paidInterest);
    // Late interest is now exclusively manual: the operator decides whether to
    // apply interest to a specific installment via "Aplicar interés".
    // No automatic mora is computed or charged.
    const totalDue = amount + manualInterest;
    const pendingAmount = Math.max(totalDue - paidAmount, 0);
    const pendingCapital = Math.max(principalPortion - paidCapital, 0);
    const pendingInterest = Math.max(interestPortion - paidInterest, 0);

    return {
      id: item.id,
      installmentNumber: item.installmentNumber,
      dueDate: item.dueDate,
      amount,
      interestApplied: item.interestApplied,
      interestAmount: manualInterest,
      principalPortion,
      interestPortion,
      paidCapital,
      paidInterest,
      pendingCapital,
      pendingInterest,
      latePenalty: 0,
      totalDue,
      pendingAmount,
      paidAmount,
      status: item.status,
      paidAt: item.paidAt
    };
  });
};

export const applyInterestToSchedule = async (
  loanId: string,
  scheduleId: string,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<{ scheduleId: string; interestAmount: number; interestApplied: true }> => {
  await assertLoanAccessForActor(loanId, actorId, actorRoles, actorBusinessId);

  const canApply = actorRoles.includes("ADMIN") || actorRoles.includes("SUPER_ADMIN") || actorRoles.includes("ROUTE_MANAGER");
  if (!canApply) {
    throw new BusinessError("You do not have permission to apply interest.");
  }

  const result = await prisma.$transaction(async (tx) => {
    const schedule = await tx.paymentSchedule.findUnique({ where: { id: scheduleId } });
    if (!schedule || schedule.loanId !== loanId) {
      throw new BusinessError("Schedule not found for this loan.");
    }

    if (schedule.interestApplied) {
      throw new BusinessError("Interest is already applied to this installment.");
    }

    const paidAmount = Math.round(decimalToNumber(schedule.paidAmount));
    if (paidAmount > 0 || schedule.status === "PAID" || schedule.status === "PARTIAL") {
      throw new BusinessError("Cannot apply interest after payments have been registered for this installment.");
    }

    const loan = await tx.loan.findUnique({
      where: { id: loanId },
      select: { totalInterest: true, installmentCount: true }
    });
    if (!loan) {
      throw new BusinessError("Loan not found.");
    }

    // Business rule (intentional): a regular installment gets its share of the loan
    // interest as an extra charge. The LAST installment is the "se pasó del plazo"
    // charge: one more full round of loan interest, minus extra interest already
    // charged on earlier installments (total extra charges are capped at one round).
    const totalInterestCOP = Math.round(decimalToNumber(loan.totalInterest));
    const share = interestSharePerInstallmentCOP(totalInterestCOP, loan.installmentCount);

    let interestToApply = share;
    const isLastInstallment = schedule.installmentNumber === loan.installmentCount;
    if (isLastInstallment) {
      const agg = await tx.paymentSchedule.aggregate({
        _sum: { interestAmount: true },
        where: { loanId, interestApplied: true }
      });
      const alreadyApplied = agg._sum.interestAmount ? Math.round(decimalToNumber(agg._sum.interestAmount)) : 0;
      interestToApply = Math.max(totalInterestCOP - alreadyApplied, 0);
    }
    if (interestToApply <= 0) {
      throw new BusinessError("Ya se cobró el máximo de interés extra permitido para este préstamo.");
    }

    const updated = await tx.paymentSchedule.update({
      where: { id: scheduleId },
      data: {
        interestApplied: true,
        interestAmount: interestToApply,
        interestAppliedAt: new Date(),
        interestAppliedById: actorId
      },
      select: { id: true, interestAmount: true, interestApplied: true }
    });

    return {
      scheduleId: updated.id,
      interestApplied: true as const,
      interestAmount: Math.round(decimalToNumber(updated.interestAmount))
    };
  });

  return result;
};
