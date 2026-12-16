// backend/src/modules/treasury/cash-book.service.ts
// Route cash book (libro de caja). Business rules agreed with the owner:
//  - Collections in CASH enter the route cash and can be lent again (reinvested).
//  - TRANSFER payments go to the business account: they never touch route cash.
//  - A loan cannot be created for more than the route's cash balance.
//  - Expenses and hand-overs to the admin cannot exceed the cash balance.
//  - Historical data is rebuilt on demand (preview first, then apply).
import type { CashMovementKind, Prisma } from "@prisma/client";
import { bogotaDayBoundsUtc, bogotaYmdFromUtcDate } from "../../shared/bogota-day.js";
import { BusinessError } from "../../shared/business-error.js";
import { prisma } from "../../shared/prisma.js";
import { sanitizePlainText } from "../../shared/sanitize.js";
import { ensureRouteAccess } from "./service.js";

type Tx = Prisma.TransactionClient;

const n = (value: Prisma.Decimal | null | undefined): number => (value ? Math.round(Number(value.toString())) : 0);

const MANUAL_KINDS: CashMovementKind[] = ["ADMIN_CREDIT", "ADMIN_WITHDRAWAL", "EXPENSE"];

const isAdmin = (roles: string[]): boolean => roles.includes("ADMIN") || roles.includes("SUPER_ADMIN");

/** Row lock on the route for the rest of the transaction: serializes balance checks. */
export const lockRouteRow = async (tx: Tx, routeId: string): Promise<void> => {
  await tx.$queryRaw`SELECT id FROM "Route" WHERE id = ${routeId} FOR UPDATE`;
};

export const routeCashBalance = async (tx: Tx, routeId: string): Promise<number> => {
  const route = await tx.route.findUniqueOrThrow({ where: { id: routeId }, select: { balance: true } });
  return n(route.balance);
};

/** Fails when the route does not hold `needed` cash. Call after lockRouteRow. */
export const assertCashAvailable = async (tx: Tx, routeId: string, needed: number, action: string): Promise<void> => {
  const balance = await routeCashBalance(tx, routeId);
  if (needed > balance) {
    const fmt = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });
    const have =
      balance < 0
        ? `la caja de la ruta está en negativo (${fmt.format(balance)}); un administrador debe acreditarla`
        : `la ruta tiene ${fmt.format(balance)} en caja`;
    throw new BusinessError(`Caja insuficiente para ${action}: ${have} y se necesitan ${fmt.format(needed)}.`, 409);
  }
};

export interface PostMovementInput {
  routeId: string;
  kind: CashMovementKind;
  /** Signed: positive = cash in, negative = cash out. */
  amount: number;
  occurredAt?: Date;
  loanId?: string | null;
  paymentId?: string | null;
  balanceLogId?: string | null;
  correctsId?: string | null;
  description?: string | null;
  createdById?: string | null;
}

/** Writes a movement and moves Route.balance by the same amount, in the caller's transaction. */
export const postCashMovement = async (tx: Tx, input: PostMovementInput) => {
  // (kind, loanId) is unique: only loan-level kinds may carry a loanId.
  if (input.loanId && input.kind !== "LOAN_DISBURSEMENT" && input.kind !== "LOAN_DISBURSEMENT_REVERSAL") {
    throw new Error(`CashMovement ${input.kind} must not carry loanId (unique per loan).`);
  }
  const occurredAt = input.occurredAt ?? new Date();
  const movement = await tx.cashMovement.create({
    data: {
      routeId: input.routeId,
      kind: input.kind,
      amount: input.amount,
      businessDate: bogotaYmdFromUtcDate(occurredAt),
      occurredAt,
      loanId: input.loanId ?? null,
      paymentId: input.paymentId ?? null,
      balanceLogId: input.balanceLogId ?? null,
      correctsId: input.correctsId ?? null,
      description: input.description ?? null,
      createdById: input.createdById ?? null
    }
  });
  await tx.route.update({ where: { id: input.routeId }, data: { balance: { increment: input.amount } } });
  return movement;
};

// ---------------------------------------------------------------- manual movements

const cleanDescription = (raw: string | undefined, required: boolean): string | null => {
  const value = sanitizePlainText(raw)?.trim() ?? "";
  if (required && value.length < 3) {
    throw new BusinessError("Describe el movimiento (mínimo 3 caracteres).");
  }
  return value.length > 0 ? value : null;
};

export const registerAdminCredit = async (
  routeId: string,
  amount: number,
  reference: string | undefined,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
) => {
  if (!isAdmin(actorRoles)) throw new BusinessError("Only administrators can credit route cash.", 403);
  await ensureRouteAccess(routeId, actorId, actorRoles, actorBusinessId);
  return prisma.$transaction(async (tx) => {
    await lockRouteRow(tx, routeId);
    return postCashMovement(tx, {
      routeId,
      kind: "ADMIN_CREDIT",
      amount,
      description: cleanDescription(reference, false),
      createdById: actorId
    });
  });
};

export const registerAdminWithdrawal = async (
  routeId: string,
  amount: number,
  description: string | undefined,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
) => {
  if (!isAdmin(actorRoles)) throw new BusinessError("Only administrators can register cash hand-overs.", 403);
  await ensureRouteAccess(routeId, actorId, actorRoles, actorBusinessId);
  const desc = cleanDescription(description, false);
  return prisma.$transaction(async (tx) => {
    await lockRouteRow(tx, routeId);
    await assertCashAvailable(tx, routeId, amount, "registrar la entrega");
    return postCashMovement(tx, { routeId, kind: "ADMIN_WITHDRAWAL", amount: -amount, description: desc, createdById: actorId });
  });
};

export const registerExpense = async (
  routeId: string,
  amount: number,
  description: string | undefined,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
) => {
  await ensureRouteAccess(routeId, actorId, actorRoles, actorBusinessId);
  const desc = cleanDescription(description, true);
  return prisma.$transaction(async (tx) => {
    await lockRouteRow(tx, routeId);
    await assertCashAvailable(tx, routeId, amount, "registrar el gasto");
    return postCashMovement(tx, { routeId, kind: "EXPENSE", amount: -amount, description: desc, createdById: actorId });
  });
};

/** Cancels a manual movement registered by mistake with an opposite CORRECTION entry (dated today). */
export const correctMovement = async (
  movementId: string,
  reason: string,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
) => {
  if (!isAdmin(actorRoles)) throw new BusinessError("Only administrators can correct cash movements.", 403);
  const original = await prisma.cashMovement.findUnique({ where: { id: movementId } });
  if (!original) throw new BusinessError("Cash movement not found.");
  await ensureRouteAccess(original.routeId, actorId, actorRoles, actorBusinessId);
  if (!MANUAL_KINDS.includes(original.kind)) {
    throw new BusinessError(
      "Solo se corrigen créditos, entregas y gastos. Préstamos y pagos se corrigen anulando el pago o eliminando el préstamo."
    );
  }
  const desc = cleanDescription(reason, true);
  return prisma.$transaction(async (tx) => {
    await lockRouteRow(tx, original.routeId);
    const already = await tx.cashMovement.findUnique({ where: { correctsId: original.id } });
    if (already) throw new BusinessError("Este movimiento ya fue corregido.", 409);
    return postCashMovement(tx, {
      routeId: original.routeId,
      kind: "CORRECTION",
      amount: -n(original.amount),
      correctsId: original.id,
      description: desc,
      createdById: actorId
    });
  });
};

// ---------------------------------------------------------------- listing

export interface CashMovementView {
  id: string;
  kind: CashMovementKind;
  amount: number;
  businessDate: string;
  occurredAt: Date;
  description: string | null;
  loanId: string | null;
  paymentId: string | null;
  clientName: string | null;
  createdByName: string | null;
  runningBalance: number;
  correctable: boolean;
  correctedById: string | null;
  correctsId: string | null;
}

export interface CashBookView {
  routeId: string;
  routeName: string;
  currentBalance: number;
  from: string;
  to: string;
  openingBalance: number;
  closingBalance: number;
  totalsByKind: Record<string, number>;
  movements: CashMovementView[];
  /** Historical items still missing from the book (rebuild not applied yet). */
  pendingRebuildItems: number;
}

export const getCashBook = async (
  routeId: string,
  fromYmd: string,
  toYmd: string,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<CashBookView> => {
  const route = await ensureRouteAccess(routeId, actorId, actorRoles, actorBusinessId);
  bogotaDayBoundsUtc(fromYmd);
  bogotaDayBoundsUtc(toYmd);
  if (fromYmd > toYmd) throw new BusinessError("La fecha inicial debe ser anterior a la final.");

  const [openingAgg, rows, preview] = await Promise.all([
    prisma.cashMovement.aggregate({ _sum: { amount: true }, where: { routeId, businessDate: { lt: fromYmd } } }),
    prisma.cashMovement.findMany({
      where: { routeId, businessDate: { gte: fromYmd, lte: toYmd } },
      orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }],
      take: 2000
    }),
    computeRebuild([routeId])
  ]);

  const userIds = [...new Set(rows.map((r) => r.createdById).filter((x): x is string => Boolean(x)))];
  const loanIds = [...new Set(rows.map((r) => r.loanId).filter((x): x is string => Boolean(x)))];
  const paymentIds = [...new Set(rows.map((r) => r.paymentId).filter((x): x is string => Boolean(x)))];
  const [users, loans, payments, corrections] = await Promise.all([
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
    loanIds.length
      ? prisma.loan.findMany({ where: { id: { in: loanIds } }, select: { id: true, client: { select: { name: true } } } })
      : [],
    paymentIds.length
      ? prisma.payment.findMany({
          where: { id: { in: paymentIds } },
          select: { id: true, loan: { select: { client: { select: { name: true } } } } }
        })
      : [],
    prisma.cashMovement.findMany({
      where: { correctsId: { in: rows.map((r) => r.id) } },
      select: { id: true, correctsId: true }
    })
  ]);
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const loanClient = new Map(loans.map((l) => [l.id, l.client.name]));
  const paymentClient = new Map(payments.map((p) => [p.id, p.loan.client.name]));
  const correctedBy = new Map(corrections.map((c) => [c.correctsId!, c.id]));

  const openingBalance = n(openingAgg._sum.amount);
  let running = openingBalance;
  const totalsByKind: Record<string, number> = {};
  const movements: CashMovementView[] = rows.map((r) => {
    const amount = n(r.amount);
    running += amount;
    totalsByKind[r.kind] = (totalsByKind[r.kind] ?? 0) + amount;
    return {
      id: r.id,
      kind: r.kind,
      amount,
      businessDate: r.businessDate,
      occurredAt: r.occurredAt,
      description: r.description,
      loanId: r.loanId,
      paymentId: r.paymentId,
      clientName: (r.paymentId ? paymentClient.get(r.paymentId) : null) ?? (r.loanId ? loanClient.get(r.loanId) : null) ?? null,
      createdByName: r.createdById ? userName.get(r.createdById) ?? null : null,
      runningBalance: running,
      correctable: MANUAL_KINDS.includes(r.kind) && !correctedBy.has(r.id),
      correctedById: correctedBy.get(r.id) ?? null,
      correctsId: r.correctsId
    };
  });

  return {
    routeId: route.id,
    routeName: route.name,
    currentBalance: n(route.balance),
    from: fromYmd,
    to: toYmd,
    openingBalance,
    closingBalance: running,
    totalsByKind,
    movements,
    pendingRebuildItems: preview.routes[0]?.missingCount ?? 0
  };
};

// ---------------------------------------------------------------- rebuild from history

interface MissingMovement extends PostMovementInput {
  occurredAt: Date;
}

export interface RebuildRoutePreview {
  routeId: string;
  routeName: string;
  balanceBefore: number;
  balanceAfter: number;
  missingCount: number;
  missingByKind: Record<string, { count: number; amount: number }>;
}

export interface RebuildPreview {
  routes: RebuildRoutePreview[];
  totalMissing: number;
}

const collectMissing = async (routeIds: string[]): Promise<Map<string, MissingMovement[]>> => {
  const [routes, movementSums, logs, loans, payments, existing] = await Promise.all([
    prisma.route.findMany({ where: { id: { in: routeIds } }, select: { id: true, balance: true, createdAt: true } }),
    prisma.cashMovement.groupBy({ by: ["routeId"], _sum: { amount: true }, where: { routeId: { in: routeIds } } }),
    prisma.managerBalanceLog.findMany({ where: { routeId: { in: routeIds } } }),
    prisma.loan.findMany({
      where: { routeId: { in: routeIds } },
      select: { id: true, routeId: true, principal: true, createdAt: true, managerId: true }
    }),
    prisma.payment.findMany({
      where: { method: "CASH", loan: { routeId: { in: routeIds } } },
      select: {
        id: true,
        amount: true,
        status: true,
        createdAt: true,
        reversedAt: true,
        registeredById: true,
        reversedById: true,
        loan: { select: { routeId: true } }
      }
    }),
    prisma.cashMovement.findMany({
      where: {
        routeId: { in: routeIds },
        OR: [
          { balanceLogId: { not: null } },
          { loanId: { not: null } },
          { paymentId: { not: null } },
          { kind: "OPENING_BALANCE" }
        ]
      },
      select: { kind: true, balanceLogId: true, loanId: true, paymentId: true, routeId: true }
    })
  ]);

  // paymentId first: early payment movements may also carry a loanId.
  const have = new Set(existing.map((e) => `${e.kind}:${e.paymentId ?? e.balanceLogId ?? e.loanId}`));
  const haveLog = new Set(existing.filter((e) => e.balanceLogId).map((e) => e.balanceLogId!));
  const out = new Map<string, MissingMovement[]>(routeIds.map((id) => [id, []]));
  const push = (m: MissingMovement): void => {
    out.get(m.routeId)?.push(m);
  };

  // Legacy Route.balance only ever moved with ManagerBalanceLog credits. Whatever part of it
  // no log explains (seeded or edited directly in the DB) becomes an OPENING_BALANCE entry.
  // Idempotent: legacy part = balance − movements already booked; minus logs not yet booked.
  // After a rebuild both terms are 0, so no second opening is ever created.
  const sumByRoute = new Map(movementSums.map((m) => [m.routeId, n(m._sum.amount)]));
  for (const route of routes) {
    const legacyBalance = n(route.balance) - (sumByRoute.get(route.id) ?? 0);
    const unbookedLogs = logs
      .filter((l) => l.routeId === route.id && !haveLog.has(l.id))
      .reduce((acc, l) => acc + (l.type === "CREDIT" ? n(l.amount) : -n(l.amount)), 0);
    const unexplained = legacyBalance - unbookedLogs;
    if (unexplained !== 0) {
      push({
        routeId: route.id,
        kind: "OPENING_BALANCE",
        amount: unexplained,
        description: "Saldo previo sin registro de crédito",
        occurredAt: route.createdAt
      });
    }
  }

  for (const log of logs) {
    if (haveLog.has(log.id)) continue;
    const amount = n(log.amount);
    push({
      routeId: log.routeId,
      kind: log.type === "CREDIT" ? "ADMIN_CREDIT" : "ADMIN_WITHDRAWAL",
      amount: log.type === "CREDIT" ? amount : -amount,
      balanceLogId: log.id,
      description: log.reference ?? "Histórico",
      createdById: log.createdById,
      occurredAt: log.createdAt
    });
  }
  for (const loan of loans) {
    if (have.has(`LOAN_DISBURSEMENT:${loan.id}`)) continue;
    push({
      routeId: loan.routeId,
      kind: "LOAN_DISBURSEMENT",
      amount: -n(loan.principal),
      loanId: loan.id,
      createdById: loan.managerId,
      occurredAt: loan.createdAt
    });
  }
  for (const p of payments) {
    if (!have.has(`PAYMENT_COLLECTION:${p.id}`)) {
      push({
        routeId: p.loan.routeId,
        kind: "PAYMENT_COLLECTION",
        amount: n(p.amount),
        paymentId: p.id,
        createdById: p.registeredById,
        occurredAt: p.createdAt
      });
    }
    if (p.status === "REVERSED" && !have.has(`PAYMENT_REVERSAL:${p.id}`)) {
      push({
        routeId: p.loan.routeId,
        kind: "PAYMENT_REVERSAL",
        amount: -n(p.amount),
        paymentId: p.id,
        createdById: p.reversedById,
        occurredAt: p.reversedAt ?? p.createdAt
      });
    }
  }
  return out;
};

const computeRebuild = async (routeIds: string[]): Promise<RebuildPreview> => {
  const [routes, sums, missing] = await Promise.all([
    prisma.route.findMany({ where: { id: { in: routeIds } }, select: { id: true, name: true, balance: true } }),
    prisma.cashMovement.groupBy({ by: ["routeId"], _sum: { amount: true }, where: { routeId: { in: routeIds } } }),
    collectMissing(routeIds)
  ]);
  const sumByRoute = new Map(sums.map((s) => [s.routeId, n(s._sum.amount)]));
  const previews = routes.map((r) => {
    const items = missing.get(r.id) ?? [];
    const missingByKind: Record<string, { count: number; amount: number }> = {};
    for (const m of items) {
      const k = (missingByKind[m.kind] ??= { count: 0, amount: 0 });
      k.count += 1;
      k.amount += m.amount;
    }
    const missingSum = items.reduce((acc, m) => acc + m.amount, 0);
    return {
      routeId: r.id,
      routeName: r.name,
      balanceBefore: n(r.balance),
      balanceAfter: (sumByRoute.get(r.id) ?? 0) + missingSum,
      missingCount: items.length,
      missingByKind
    };
  });
  return { routes: previews, totalMissing: previews.reduce((a, p) => a + p.missingCount, 0) };
};

const scopedRouteIds = async (actorRoles: string[], actorBusinessId: string | null): Promise<string[]> => {
  if (!isAdmin(actorRoles)) throw new BusinessError("Only administrators can rebuild the cash book.", 403);
  const isSuper = actorRoles.includes("SUPER_ADMIN");
  if (!isSuper && !actorBusinessId) return [];
  const routes = await prisma.route.findMany({
    where: isSuper ? {} : { businessId: actorBusinessId },
    select: { id: true },
    orderBy: { name: "asc" }
  });
  return routes.map((r) => r.id);
};

/** Rebuild preview limited to given routes (used by the daily close banner). */
export const previewRebuildForRoutes = async (routeIds: string[]): Promise<RebuildPreview> => computeRebuild(routeIds);

export const previewRebuild = async (actorRoles: string[], actorBusinessId: string | null): Promise<RebuildPreview> => {
  return computeRebuild(await scopedRouteIds(actorRoles, actorBusinessId));
};

/** Generates the missing historical movements and sets Route.balance = sum of the book. Idempotent. */
export const applyRebuild = async (actorRoles: string[], actorBusinessId: string | null): Promise<RebuildPreview> => {
  const routeIds = await scopedRouteIds(actorRoles, actorBusinessId);
  for (const routeId of routeIds) {
    await prisma.$transaction(
      async (tx) => {
        await lockRouteRow(tx, routeId);
        const missing = (await collectMissing([routeId])).get(routeId) ?? [];
        if (missing.length > 0) {
          await tx.cashMovement.createMany({
            data: missing.map((m) => ({
              routeId: m.routeId,
              kind: m.kind,
              amount: m.amount,
              businessDate: bogotaYmdFromUtcDate(m.occurredAt),
              occurredAt: m.occurredAt,
              loanId: m.loanId ?? null,
              paymentId: m.paymentId ?? null,
              balanceLogId: m.balanceLogId ?? null,
              description: m.description ?? null,
              createdById: m.createdById ?? null
            })),
            skipDuplicates: true
          });
        }
        const agg = await tx.cashMovement.aggregate({ _sum: { amount: true }, where: { routeId } });
        await tx.route.update({ where: { id: routeId }, data: { balance: n(agg._sum.amount) } });
      },
      { timeout: 60_000 }
    );
  }
  return computeRebuild(routeIds);
};
