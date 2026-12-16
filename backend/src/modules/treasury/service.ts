// backend/src/modules/treasury/service.ts
import { BusinessError } from "../../shared/business-error.js";
import { Prisma } from "@prisma/client";
import type { Frequency, LiquidationReviewStatus } from "@prisma/client";
import { bogotaDayBoundsUtc, getBogotaTodayYmd } from "../../shared/bogota-day.js";
import { prisma } from "../../shared/prisma.js";
import { sanitizePlainText } from "../../shared/sanitize.js";
import { slicePage } from "../../shared/pagination.schema.js";
import { previewRebuildForRoutes, registerAdminCredit } from "./cash-book.service.js";
import type { CreditRouteInput } from "./schema.js";

const decimalToNumber = (value: Prisma.Decimal): number => Number(value.toString());

export const assertManagerInBusinessScope = async (
  managerId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<void> => {
  if (actorRoles.includes("SUPER_ADMIN")) {
    return;
  }
  const manager = await prisma.user.findUnique({
    where: { id: managerId },
    select: { businessId: true }
  });
  if (!actorBusinessId || !manager || manager.businessId !== actorBusinessId) {
    throw new BusinessError("You do not have access to this manager.");
  }
};

const FREQUENCIES: Frequency[] = ["DAILY", "WEEKLY", "BIWEEKLY", "MONTHLY"];

interface RouteBalanceView {
  routeId: string;
  routeName: string;
  managerId: string;
  currentBalance: number;
  totalCredits: number;
  totalDebits: number;
}

interface CreditResult {
  routeId: string;
  updatedBalance: number;
  creditedAmount: number;
}

export interface LiquidationView {
  managerId: string;
  routeId: string;
  routeName: string;
  assignedBalance: number;
  currentBalance: number;
  recoveredPayments: number;
  activePortfolio: number;
  amountToReturn: number;
}

export interface LiquidationRouteBreakdown {
  routeId: string;
  routeName: string;
  /** Cash at the end of the selected day (from the cash book). */
  cashInRoute: number;
  openingCash: number;
  cashCollectedOnDate: number;
  transferCollectedOnDate: number;
  expensesOnDate: number;
  activePortfolio: number;
  collectedOnDate: number;
  lentPrincipalOnDate: number;
  overdueInstallmentsOutstanding: number;
}

export interface LiquidationFrequencyBreakdown {
  frequency: Frequency;
  label: string;
  collectedOnDate: number;
  lentPrincipalOnDate: number;
  activeLoansCount: number;
  overdueInstallmentsOutstanding: number;
}

/** Cash movement of the day for all routes of a manager. closing = opening + sum of the rest. */
export interface CashDaySummary {
  opening: number;
  collections: number;
  reversals: number;
  disbursements: number;
  disbursementReversals: number;
  credits: number;
  withdrawals: number;
  expenses: number;
  corrections: number;
  closing: number;
}

export interface LiquidationDetailView extends LiquidationView {
  asOfDate: string;
  cashDay: CashDaySummary;
  /** Payments received by transfer that day: business account, not the collector's cash. */
  transfersOnDate: number;
  /** Historical items still missing from the cash book (rebuild not applied). */
  pendingRebuildItems: number;
  totalsOnDate: {
    collected: number;
    lentPrincipal: number;
  };
  byRoute: LiquidationRouteBreakdown[];
  byFrequency: LiquidationFrequencyBreakdown[];
}

const frequencyLabel = (f: Frequency): string => {
  switch (f) {
    case "DAILY":
      return "Diaria";
    case "WEEKLY":
      return "Semanal";
    case "BIWEEKLY":
      return "Quincenal";
    case "MONTHLY":
      return "Mensual";
    default:
      return f;
  }
};

export const ensureRouteAccess = async (
  routeId: string,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<{ id: string; name: string; managerId: string; balance: Prisma.Decimal }> => {
  const route = await prisma.route.findUnique({
    where: { id: routeId }
  });

  if (!route) {
    throw new BusinessError("Route not found.");
  }

  const isSuper = actorRoles.includes("SUPER_ADMIN");
  const isAdmin = actorRoles.includes("ADMIN") && !isSuper;
  const isOwnerManager = actorRoles.includes("ROUTE_MANAGER") && route.managerId === actorId;

  if (isAdmin) {
    if (!actorBusinessId || route.businessId !== actorBusinessId) {
      throw new BusinessError("You do not have access to this route.");
    }
  } else if (!isSuper && !isOwnerManager) {
    throw new BusinessError("You do not have access to this route.");
  }

  return route;
};

export const getRouteBalance = async (
  routeId: string,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<RouteBalanceView> => {
  const route = await ensureRouteAccess(routeId, actorId, actorRoles, actorBusinessId);

  // From the cash book: everything that entered vs. left the route's cash.
  const [inAgg, outAgg] = await Promise.all([
    prisma.cashMovement.aggregate({ _sum: { amount: true }, where: { routeId, amount: { gt: 0 } } }),
    prisma.cashMovement.aggregate({ _sum: { amount: true }, where: { routeId, amount: { lt: 0 } } })
  ]);

  return {
    routeId: route.id,
    routeName: route.name,
    managerId: route.managerId,
    currentBalance: decimalToNumber(route.balance),
    totalCredits: inAgg._sum.amount ? decimalToNumber(inAgg._sum.amount) : 0,
    totalDebits: outAgg._sum.amount ? Math.abs(decimalToNumber(outAgg._sum.amount)) : 0
  };
};

export const creditRouteBalance = async (
  input: CreditRouteInput,
  createdById: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<CreditResult> => {
  const movement = await registerAdminCredit(
    input.routeId,
    input.amount,
    input.reference,
    createdById,
    actorRoles,
    actorBusinessId
  );
  const route = await prisma.route.findUniqueOrThrow({ where: { id: movement.routeId }, select: { balance: true } });
  return {
    routeId: movement.routeId,
    updatedBalance: decimalToNumber(route.balance),
    creditedAmount: input.amount
  };
};

interface PortfolioRow {
  routeId: string;
  pending: Prisma.Decimal | null;
  overdue: Prisma.Decimal | null;
}

/** Outstanding balance (incl. applied late charges) and overdue part, per route, of non-completed loans. */
const portfolioByRoute = async (routeIds: string[]): Promise<Map<string, { pending: number; overdue: number }>> => {
  if (routeIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<PortfolioRow[]>`
    SELECT l."routeId" AS "routeId",
      SUM(s."amount" + CASE WHEN s."interestApplied" THEN s."interestAmount" ELSE 0 END - s."paidAmount") AS "pending",
      SUM(s."amount" + CASE WHEN s."interestApplied" THEN s."interestAmount" ELSE 0 END - s."paidAmount")
        FILTER (WHERE s."status" = 'OVERDUE') AS "overdue"
    FROM "PaymentSchedule" s
    JOIN "Loan" l ON l."id" = s."loanId"
    WHERE l."routeId" IN (${Prisma.join(routeIds)}) AND l."status" <> 'COMPLETED' AND s."status" <> 'PAID'
    GROUP BY l."routeId"`;
  return new Map(
    rows.map((r) => [
      r.routeId,
      {
        pending: r.pending ? Math.round(decimalToNumber(r.pending)) : 0,
        overdue: r.overdue ? Math.round(decimalToNumber(r.overdue)) : 0
      }
    ])
  );
};

const managerRoutes = async (managerId: string) => {
  const routes = await prisma.route.findMany({
    where: { managerId },
    select: { id: true, name: true, balance: true },
    orderBy: { name: "asc" }
  });
  if (routes.length === 0) {
    throw new BusinessError("Manager route not found.");
  }
  return routes;
};

const buildLiquidationBase = async (managerId: string): Promise<LiquidationView> => {
  const routes = await managerRoutes(managerId);
  const routeIds = routes.map((r) => r.id);
  const firstRoute = routes[0]!;

  const [byKind, portfolio] = await Promise.all([
    prisma.cashMovement.groupBy({ by: ["kind"], _sum: { amount: true }, where: { routeId: { in: routeIds } } }),
    portfolioByRoute(routeIds)
  ]);
  const kindSum = (kinds: string[]): number =>
    byKind.filter((k) => kinds.includes(k.kind)).reduce((acc, k) => acc + (k._sum.amount ? decimalToNumber(k._sum.amount) : 0), 0);

  const currentBalance = routes.reduce((acc, r) => acc + decimalToNumber(r.balance), 0);
  const activePortfolio = [...portfolio.values()].reduce((acc, p) => acc + p.pending, 0);

  return {
    managerId,
    routeId: firstRoute.id,
    routeName: firstRoute.name,
    // Net cash the admin has put into these routes (credits minus hand-overs).
    assignedBalance: Math.round(kindSum(["ADMIN_CREDIT", "ADMIN_WITHDRAWAL"])),
    currentBalance: Math.round(currentBalance),
    // Net cash collected (collections minus reversals), all time.
    recoveredPayments: Math.round(kindSum(["PAYMENT_COLLECTION", "PAYMENT_REVERSAL"])),
    activePortfolio: Math.round(activePortfolio),
    // Cash the collector holds and must account for.
    amountToReturn: Math.max(Math.round(currentBalance), 0)
  };
};

export const getManagerLiquidation = async (managerId: string): Promise<LiquidationView> => {
  return buildLiquidationBase(managerId);
};

const overdueOutstandingForLoanIds = async (loanIds: string[]): Promise<number> => {
  if (loanIds.length === 0) return 0;
  const rows = await prisma.paymentSchedule.findMany({
    where: {
      loanId: { in: loanIds },
      status: "OVERDUE"
    },
    select: { amount: true, paidAmount: true, interestApplied: true, interestAmount: true }
  });
  return Math.round(
    rows.reduce(
      (s, row) =>
        s +
        (decimalToNumber(row.amount) +
          (row.interestApplied ? decimalToNumber(row.interestAmount) : 0) -
          decimalToNumber(row.paidAmount)),
      0
    )
  );
};

const emptyCashDay = (): CashDaySummary => ({
  opening: 0,
  collections: 0,
  reversals: 0,
  disbursements: 0,
  disbursementReversals: 0,
  credits: 0,
  withdrawals: 0,
  expenses: 0,
  corrections: 0,
  closing: 0
});

const KIND_TO_FIELD: Record<string, keyof CashDaySummary> = {
  PAYMENT_COLLECTION: "collections",
  PAYMENT_REVERSAL: "reversals",
  LOAN_DISBURSEMENT: "disbursements",
  LOAN_DISBURSEMENT_REVERSAL: "disbursementReversals",
  ADMIN_CREDIT: "credits",
  ADMIN_WITHDRAWAL: "withdrawals",
  EXPENSE: "expenses",
  CORRECTION: "corrections"
};

export const getManagerLiquidationDetail = async (
  managerId: string,
  dateYmd: string
): Promise<LiquidationDetailView> => {
  const base = await buildLiquidationBase(managerId);
  const { start, endExclusive } = bogotaDayBoundsUtc(dateYmd);
  const routes = await managerRoutes(managerId);
  const routeIds = routes.map((r) => r.id);

  const [openingRows, dayRows, payments, loansOnDate, portfolio, rebuild] = await Promise.all([
    prisma.cashMovement.groupBy({
      by: ["routeId"],
      _sum: { amount: true },
      where: { routeId: { in: routeIds }, businessDate: { lt: dateYmd } }
    }),
    prisma.cashMovement.groupBy({
      by: ["routeId", "kind"],
      _sum: { amount: true },
      where: { routeId: { in: routeIds }, businessDate: dateYmd }
    }),
    prisma.payment.findMany({
      where: { status: "ACTIVE", createdAt: { gte: start, lt: endExclusive }, loan: { routeId: { in: routeIds } } },
      select: { amount: true, method: true, loan: { select: { routeId: true, frequency: true } } }
    }),
    prisma.loan.findMany({
      where: { routeId: { in: routeIds }, createdAt: { gte: start, lt: endExclusive } },
      select: { routeId: true, principal: true, frequency: true }
    }),
    portfolioByRoute(routeIds),
    previewRebuildForRoutes(routeIds)
  ]);

  const openingByRoute = new Map(
    openingRows.map((r) => [r.routeId, r._sum.amount ? Math.round(decimalToNumber(r._sum.amount)) : 0])
  );
  const cashDay = emptyCashDay();
  const dayByRoute = new Map<string, CashDaySummary>();
  for (const r of routes) {
    const d = emptyCashDay();
    d.opening = openingByRoute.get(r.id) ?? 0;
    d.closing = d.opening;
    dayByRoute.set(r.id, d);
  }
  for (const row of dayRows) {
    const d = dayByRoute.get(row.routeId);
    const field = KIND_TO_FIELD[row.kind];
    if (!d || !field) continue;
    const amount = row._sum.amount ? Math.round(decimalToNumber(row._sum.amount)) : 0;
    d[field] += amount;
    d.closing += amount;
  }
  for (const d of dayByRoute.values()) {
    (Object.keys(cashDay) as (keyof CashDaySummary)[]).forEach((k) => {
      cashDay[k] += d[k];
    });
  }

  const byRoute: LiquidationRouteBreakdown[] = routes.map((r) => {
    const d = dayByRoute.get(r.id) ?? emptyCashDay();
    const routePayments = payments.filter((p) => p.loan.routeId === r.id);
    const cashCollected = routePayments
      .filter((p) => p.method === "CASH")
      .reduce((acc, p) => acc + Math.round(decimalToNumber(p.amount)), 0);
    const transferCollected = routePayments
      .filter((p) => p.method === "TRANSFER")
      .reduce((acc, p) => acc + Math.round(decimalToNumber(p.amount)), 0);
    return {
      routeId: r.id,
      routeName: r.name,
      cashInRoute: d.closing,
      openingCash: d.opening,
      cashCollectedOnDate: cashCollected,
      transferCollectedOnDate: transferCollected,
      expensesOnDate: Math.abs(d.expenses),
      activePortfolio: portfolio.get(r.id)?.pending ?? 0,
      collectedOnDate: cashCollected + transferCollected,
      lentPrincipalOnDate: loansOnDate
        .filter((l) => l.routeId === r.id)
        .reduce((acc, l) => acc + Math.round(decimalToNumber(l.principal)), 0),
      overdueInstallmentsOutstanding: portfolio.get(r.id)?.overdue ?? 0
    };
  });

  const byFrequency: LiquidationFrequencyBreakdown[] = [];
  for (const f of FREQUENCIES) {
    const [activeLoans, loanRows] = await Promise.all([
      prisma.loan.count({ where: { routeId: { in: routeIds }, frequency: f, status: "ACTIVE" } }),
      prisma.loan.findMany({ where: { routeId: { in: routeIds }, frequency: f, status: "ACTIVE" }, select: { id: true } })
    ]);
    byFrequency.push({
      frequency: f,
      label: frequencyLabel(f),
      collectedOnDate: payments
        .filter((p) => p.loan.frequency === f)
        .reduce((acc, p) => acc + Math.round(decimalToNumber(p.amount)), 0),
      lentPrincipalOnDate: loansOnDate
        .filter((l) => l.frequency === f)
        .reduce((acc, l) => acc + Math.round(decimalToNumber(l.principal)), 0),
      activeLoansCount: activeLoans,
      overdueInstallmentsOutstanding: await overdueOutstandingForLoanIds(loanRows.map((x) => x.id))
    });
  }

  const totalsOnDate = {
    collected: byRoute.reduce((s, x) => s + x.collectedOnDate, 0),
    lentPrincipal: byRoute.reduce((s, x) => s + x.lentPrincipalOnDate, 0)
  };

  return {
    ...base,
    asOfDate: dateYmd,
    totalsOnDate,
    byRoute,
    byFrequency,
    cashDay,
    transfersOnDate: byRoute.reduce((s, x) => s + x.transferCollectedOnDate, 0),
    pendingRebuildItems: rebuild.totalMissing
  };
};

export const resolveLiquidationDate = (input?: string): string => {
  if (!input) {
    return getBogotaTodayYmd();
  }
  bogotaDayBoundsUtc(input);
  return input;
};

export type LiquidationReviewRowStatus = "NOT_SUBMITTED" | LiquidationReviewStatus;

export interface LiquidationReviewRowView {
  managerId: string;
  managerName: string;
  businessDate: string;
  /** Cash the book says the collector should hold at the end of the day. */
  expectedCash: number;
  /** Cash the collector declared when submitting (null if not submitted). */
  countedCash: number | null;
  /** counted − expected. Negative = faltante, positive = sobrante. */
  cashDifference: number | null;
  transfersOnDate: number;
  expensesOnDate: number;
  cashDay: CashDaySummary;
  collectedOnDate: number;
  lentPrincipalOnDate: number;
  netCashflowDay: number;
  cashInRoutes: number;
  availableToLend: number;
  reviewStatus: LiquidationReviewRowStatus;
  managerNote: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedByName: string | null;
  reviewNote: string | null;
}

const mapReviewToRowStatus = (status: LiquidationReviewStatus | null): LiquidationReviewRowStatus => {
  if (!status) {
    return "NOT_SUBMITTED";
  }
  return status;
};

export const buildLiquidationReviewRow = async (
  managerId: string,
  dateYmd: string
): Promise<LiquidationReviewRowView> => {
  const [detail, manager, review] = await Promise.all([
    getManagerLiquidationDetail(managerId, dateYmd),
    prisma.user.findUnique({ where: { id: managerId }, select: { name: true } }),
    prisma.liquidationReview.findUnique({
      where: {
        managerId_businessDate: {
          managerId,
          businessDate: dateYmd
        }
      },
      include: {
        reviewedBy: { select: { name: true } }
      }
    })
  ]);

  const collectedOnDate = detail.totalsOnDate.collected;
  const lentPrincipalOnDate = detail.totalsOnDate.lentPrincipal;
  const expectedCash = detail.cashDay.closing;
  const countedCash = review?.countedCash ? Math.round(decimalToNumber(review.countedCash)) : null;

  return {
    managerId,
    managerName: manager?.name ?? managerId,
    businessDate: dateYmd,
    expectedCash,
    countedCash,
    cashDifference: countedCash === null ? null : countedCash - expectedCash,
    transfersOnDate: detail.transfersOnDate,
    expensesOnDate: Math.abs(detail.cashDay.expenses),
    cashDay: detail.cashDay,
    collectedOnDate,
    lentPrincipalOnDate,
    // Change in the collector's cash during the day.
    netCashflowDay: detail.cashDay.closing - detail.cashDay.opening,
    cashInRoutes: expectedCash,
    availableToLend: Math.max(expectedCash, 0),
    reviewStatus: mapReviewToRowStatus(review?.status ?? null),
    managerNote: review?.managerNote ?? null,
    submittedAt: review?.submittedAt ? review.submittedAt.toISOString() : null,
    reviewedAt: review?.reviewedAt ? review.reviewedAt.toISOString() : null,
    reviewedByName: review?.reviewedBy?.name ?? null,
    reviewNote: review?.reviewNote ?? null
  };
};

export const listLiquidationReviewsForAdmin = async (
  dateYmd: string,
  page: number,
  limit: number,
  actorBusinessId: string | null,
  isSuperAdmin: boolean
): Promise<{ data: LiquidationReviewRowView[]; total: number; page: number; limit: number }> => {
  const routeRows = await prisma.route.findMany({
    select: { managerId: true },
    distinct: ["managerId"],
    where: isSuperAdmin
      ? {}
      : actorBusinessId
        ? { businessId: actorBusinessId }
        : { id: { in: [] } }
  });
  const managerIds = routeRows.map((r) => r.managerId);
  const managers = await prisma.user.findMany({
    where: { id: { in: managerIds } },
    select: { id: true, name: true }
  });
  const nameById = new Map(managers.map((m) => [m.id, m.name]));
  const sortedIds = [...managerIds].sort((a, b) => {
    const na = nameById.get(a) ?? a;
    const nb = nameById.get(b) ?? b;
    return na.localeCompare(nb, "es");
  });

  const total = sortedIds.length;
  const { data: pageIds, page: safePage } = slicePage(sortedIds, page, limit);

  const data: LiquidationReviewRowView[] = await Promise.all(
    pageIds.map((id) => buildLiquidationReviewRow(id, dateYmd))
  );

  return { data, total, page: safePage, limit };
};

export const getLiquidationReviewForManagerSelf = async (
  managerId: string,
  dateYmd: string
): Promise<LiquidationReviewRowView> => {
  return buildLiquidationReviewRow(managerId, dateYmd);
};

export const submitLiquidationReview = async (
  managerId: string,
  dateYmd: string,
  managerNote: string | undefined,
  countedCash: number
): Promise<LiquidationReviewRowView> => {
  const routeCount = await prisma.route.count({ where: { managerId } });
  if (routeCount === 0) {
    throw new BusinessError("You have no assigned routes.");
  }

  const existing = await prisma.liquidationReview.findUnique({
    where: {
      managerId_businessDate: {
        managerId,
        businessDate: dateYmd
      }
    }
  });

  if (existing?.status === "APPROVED") {
    throw new BusinessError("Liquidation for this date is already approved.");
  }

  const safeManagerNote = sanitizePlainText(managerNote);

  if (existing?.status === "SUBMITTED") {
    await prisma.liquidationReview.update({
      where: { id: existing.id },
      data: {
        managerNote: safeManagerNote ?? null,
        countedCash,
        submittedAt: new Date()
      }
    });
    return buildLiquidationReviewRow(managerId, dateYmd);
  }

  await prisma.liquidationReview.upsert({
    where: {
      managerId_businessDate: {
        managerId,
        businessDate: dateYmd
      }
    },
    create: {
      managerId,
      businessDate: dateYmd,
      status: "SUBMITTED",
      managerNote: safeManagerNote ?? null,
      countedCash
    },
    update: {
      status: "SUBMITTED",
      managerNote: safeManagerNote ?? null,
      countedCash,
      submittedAt: new Date(),
      reviewedAt: null,
      reviewedById: null,
      reviewNote: null
    }
  });

  return buildLiquidationReviewRow(managerId, dateYmd);
};

export const approveLiquidationReview = async (
  reviewerId: string,
  managerId: string,
  dateYmd: string,
  reviewNote: string | undefined,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<LiquidationReviewRowView> => {
  await assertManagerInBusinessScope(managerId, actorRoles, actorBusinessId);

  const existing = await prisma.liquidationReview.findUnique({
    where: {
      managerId_businessDate: {
        managerId,
        businessDate: dateYmd
      }
    }
  });

  if (!existing) {
    throw new BusinessError("No liquidation submission found for this manager and date.");
  }
  if (existing.status !== "SUBMITTED") {
    throw new BusinessError("Only a submitted liquidation can be approved.");
  }

  const safeReviewNote = sanitizePlainText(reviewNote);

  await prisma.liquidationReview.update({
    where: { id: existing.id },
    data: {
      status: "APPROVED",
      reviewedAt: new Date(),
      reviewedById: reviewerId,
      reviewNote: safeReviewNote ?? null
    }
  });

  return buildLiquidationReviewRow(managerId, dateYmd);
};

export const rejectLiquidationReview = async (
  reviewerId: string,
  managerId: string,
  dateYmd: string,
  reason: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<LiquidationReviewRowView> => {
  await assertManagerInBusinessScope(managerId, actorRoles, actorBusinessId);

  const existing = await prisma.liquidationReview.findUnique({
    where: {
      managerId_businessDate: {
        managerId,
        businessDate: dateYmd
      }
    }
  });

  if (!existing) {
    throw new BusinessError("No liquidation submission found for this manager and date.");
  }
  if (existing.status !== "SUBMITTED") {
    throw new BusinessError("Only a submitted liquidation can be rejected.");
  }

  const safeReason = sanitizePlainText(reason);
  if (!safeReason || safeReason.length < 3) {
    throw new BusinessError("Invalid rejection reason.");
  }

  await prisma.liquidationReview.update({
    where: { id: existing.id },
    data: {
      status: "REJECTED",
      reviewedAt: new Date(),
      reviewedById: reviewerId,
      reviewNote: safeReason
    }
  });

  return buildLiquidationReviewRow(managerId, dateYmd);
};
