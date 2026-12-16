// backend/src/modules/treasury/controller.ts
import type { FastifyReply, FastifyRequest } from "fastify";
import { clientIp, userAgentHeader, writeAuditLog } from "../../shared/audit.js";
import { ensureActor } from "../../shared/request-actor.js";
import {
  creditRouteSchema,
  liquidationQuerySchema,
  liquidationReviewApproveBodySchema,
  liquidationReviewDateBodySchema,
  liquidationReviewRejectBodySchema,
  liquidationReviewsListQuerySchema,
  managerIdParamsSchema,
  reviewManagerParamsSchema,
  routeIdParamsSchema,
  cashAmountBodySchema,
  cashBookQuerySchema,
  correctionBodySchema,
  movementIdParamsSchema
} from "./schema.js";
import * as cashBook from "./cash-book.service.js";
import * as treasuryService from "./service.js";

export const getRouteBalanceController = async (
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> => {
  const actor = ensureActor(request);
  const { routeId } = routeIdParamsSchema.parse(request.params);
  const result = await treasuryService.getRouteBalance(
    routeId,
    actor.id,
    actor.roles,
    actor.businessId
  );
  reply.send({
    data: result
  });
};

export const creditRouteController = async (
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> => {
  const actor = ensureActor(request);
  const input = creditRouteSchema.parse(request.body);
  const result = await treasuryService.creditRouteBalance(
    input,
    actor.id,
    actor.roles,
    actor.businessId
  );
  await writeAuditLog({
    userId: actor.id,
    action: "TREASURY_ROUTE_CREDIT",
    resourceType: "route",
    resourceId: input.routeId,
    newValue: { amount: input.amount, reference: input.reference ?? null },
    ip: clientIp(request),
    userAgent: userAgentHeader(request)
  });
  reply.send({
    data: result,
    message: "Route credited successfully."
  });
};

export const getLiquidationController = async (
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> => {
  const actor = ensureActor(request);
  const { id } = managerIdParamsSchema.parse(request.params);
  const query = liquidationQuerySchema.parse(request.query);

  const isSuper = actor.roles.includes("SUPER_ADMIN");
  const isAdmin = actor.roles.includes("ADMIN");
  const isSelfManager = actor.roles.includes("ROUTE_MANAGER") && id === actor.id;
  if (!isSuper && !isAdmin && !isSelfManager) {
    reply.code(403).send({
      statusCode: 403,
      error: "Forbidden",
      message: "You can only view your own liquidation."
    });
    return;
  }

  if (isAdmin && !isSuper) {
    try {
      await treasuryService.assertManagerInBusinessScope(id, actor.roles, actor.businessId);
    } catch {
      reply.code(403).send({
        statusCode: 403,
        error: "Forbidden",
        message: "You do not have access to this liquidation."
      });
      return;
    }
  }

  const dateYmd = treasuryService.resolveLiquidationDate(query.date);
  const result = await treasuryService.getManagerLiquidationDetail(id, dateYmd);
  reply.send({
    data: result
  });
};

export const listLiquidationReviewsController = async (
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> => {
  const actor = ensureActor(request);
  const isAdmin = actor.roles.includes("ADMIN") || actor.roles.includes("SUPER_ADMIN");
  if (!isAdmin) {
    reply.code(403).send({
      statusCode: 403,
      error: "Forbidden",
      message: "Only administrators can list liquidation reviews."
    });
    return;
  }

  const query = liquidationReviewsListQuerySchema.parse(request.query);
  const dateYmd = treasuryService.resolveLiquidationDate(query.date);
  const isSuper = actor.roles.includes("SUPER_ADMIN");
  const result = await treasuryService.listLiquidationReviewsForAdmin(
    dateYmd,
    query.page,
    query.limit,
    actor.businessId,
    isSuper
  );
  reply.send({
    data: result.data,
    total: result.total,
    page: result.page,
    limit: result.limit
  });
};

export const getMyLiquidationReviewController = async (
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> => {
  const actor = ensureActor(request);
  if (!actor.roles.includes("ROUTE_MANAGER")) {
    reply.code(403).send({
      statusCode: 403,
      error: "Forbidden",
      message: "Only route managers can access this resource."
    });
    return;
  }

  const query = liquidationQuerySchema.parse(request.query);
  const dateYmd = treasuryService.resolveLiquidationDate(query.date);
  const result = await treasuryService.getLiquidationReviewForManagerSelf(actor.id, dateYmd);
  reply.send({ data: result });
};

export const submitLiquidationReviewController = async (
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> => {
  const actor = ensureActor(request);
  if (!actor.roles.includes("ROUTE_MANAGER")) {
    reply.code(403).send({
      statusCode: 403,
      error: "Forbidden",
      message: "Only route managers can submit liquidation reviews."
    });
    return;
  }

  const body = liquidationReviewDateBodySchema.parse(request.body);
  const dateYmd = treasuryService.resolveLiquidationDate(body.date);
  const result = await treasuryService.submitLiquidationReview(actor.id, dateYmd, body.managerNote, body.countedCash);
  await writeAuditLog({
    userId: actor.id,
    action: "LIQUIDATION_SUBMIT",
    resourceType: "liquidation_review",
    resourceId: `${actor.id}:${dateYmd}`,
    newValue: {
      businessDate: dateYmd,
      countedCash: body.countedCash,
      expectedCash: result.expectedCash,
      cashDifference: result.cashDifference
    },
    ip: clientIp(request),
    userAgent: userAgentHeader(request)
  });
  reply.send({
    data: result,
    message: "Liquidation submitted for review."
  });
};

export const approveLiquidationReviewController = async (
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> => {
  const actor = ensureActor(request);
  const isAdmin = actor.roles.includes("ADMIN") || actor.roles.includes("SUPER_ADMIN");
  if (!isAdmin) {
    reply.code(403).send({
      statusCode: 403,
      error: "Forbidden",
      message: "Only administrators can approve liquidation reviews."
    });
    return;
  }

  const { managerId } = reviewManagerParamsSchema.parse(request.params);
  const body = liquidationReviewApproveBodySchema.parse(request.body);
  const dateYmd = treasuryService.resolveLiquidationDate(body.date);
  const result = await treasuryService.approveLiquidationReview(
    actor.id,
    managerId,
    dateYmd,
    body.reviewNote,
    actor.roles,
    actor.businessId
  );
  await writeAuditLog({
    userId: actor.id,
    action: "LIQUIDATION_APPROVE",
    resourceType: "liquidation_review",
    resourceId: `${managerId}:${dateYmd}`,
    newValue: { businessDate: dateYmd },
    ip: clientIp(request),
    userAgent: userAgentHeader(request)
  });
  reply.send({
    data: result,
    message: "Liquidation approved."
  });
};

export const rejectLiquidationReviewController = async (
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> => {
  const actor = ensureActor(request);
  const isAdmin = actor.roles.includes("ADMIN") || actor.roles.includes("SUPER_ADMIN");
  if (!isAdmin) {
    reply.code(403).send({
      statusCode: 403,
      error: "Forbidden",
      message: "Only administrators can reject liquidation reviews."
    });
    return;
  }

  const { managerId } = reviewManagerParamsSchema.parse(request.params);
  const body = liquidationReviewRejectBodySchema.parse(request.body);
  const dateYmd = treasuryService.resolveLiquidationDate(body.date);
  const result = await treasuryService.rejectLiquidationReview(
    actor.id,
    managerId,
    dateYmd,
    body.reason,
    actor.roles,
    actor.businessId
  );
  await writeAuditLog({
    userId: actor.id,
    action: "LIQUIDATION_REJECT",
    resourceType: "liquidation_review",
    resourceId: `${managerId}:${dateYmd}`,
    newValue: { businessDate: dateYmd },
    ip: clientIp(request),
    userAgent: userAgentHeader(request)
  });
  reply.send({
    data: result,
    message: "Liquidation rejected."
  });
};

// ------------------------------------------------------------------ cash book

export const getCashBookController = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const actor = ensureActor(request);
  const { routeId } = routeIdParamsSchema.parse(request.params);
  const { from, to } = cashBookQuerySchema.parse(request.query);
  const data = await cashBook.getCashBook(routeId, from, to, actor.id, actor.roles, actor.businessId);
  reply.send({ data });
};

const auditCash = async (
  request: FastifyRequest,
  actorId: string,
  action: string,
  movement: { id: string; routeId: string; kind: string; amount: unknown; description: string | null }
): Promise<void> => {
  await writeAuditLog({
    userId: actorId,
    action,
    resourceType: "cash_movement",
    resourceId: movement.id,
    newValue: {
      routeId: movement.routeId,
      kind: movement.kind,
      amount: Number(String(movement.amount)),
      description: movement.description
    },
    ip: clientIp(request),
    userAgent: userAgentHeader(request)
  });
};

export const registerExpenseController = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const actor = ensureActor(request);
  const { routeId } = routeIdParamsSchema.parse(request.params);
  const body = cashAmountBodySchema.parse(request.body);
  const movement = await cashBook.registerExpense(routeId, body.amount, body.description, actor.id, actor.roles, actor.businessId);
  await auditCash(request, actor.id, "CASH_EXPENSE", movement);
  reply.code(201).send({ data: { id: movement.id }, message: "Gasto registrado." });
};

export const registerWithdrawalController = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const actor = ensureActor(request);
  const { routeId } = routeIdParamsSchema.parse(request.params);
  const body = cashAmountBodySchema.parse(request.body);
  const movement = await cashBook.registerAdminWithdrawal(
    routeId,
    body.amount,
    body.description,
    actor.id,
    actor.roles,
    actor.businessId
  );
  await auditCash(request, actor.id, "CASH_WITHDRAWAL", movement);
  reply.code(201).send({ data: { id: movement.id }, message: "Entrega registrada." });
};

export const correctMovementController = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const actor = ensureActor(request);
  const { movementId } = movementIdParamsSchema.parse(request.params);
  const { reason } = correctionBodySchema.parse(request.body);
  const movement = await cashBook.correctMovement(movementId, reason, actor.id, actor.roles, actor.businessId);
  await auditCash(request, actor.id, "CASH_CORRECTION", movement);
  reply.code(201).send({ data: { id: movement.id }, message: "Movimiento corregido." });
};

export const previewRebuildController = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const actor = ensureActor(request);
  const data = await cashBook.previewRebuild(actor.roles, actor.businessId);
  reply.send({ data });
};

export const applyRebuildController = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const actor = ensureActor(request);
  const before = await cashBook.previewRebuild(actor.roles, actor.businessId);
  const data = await cashBook.applyRebuild(actor.roles, actor.businessId);
  await writeAuditLog({
    userId: actor.id,
    action: "CASH_BOOK_REBUILD",
    resourceType: "cash_book",
    resourceId: actor.businessId ?? "all",
    oldValue: before.routes.map((r) => ({ routeId: r.routeId, balance: r.balanceBefore, missing: r.missingCount })),
    newValue: data.routes.map((r) => ({ routeId: r.routeId, balance: r.balanceAfter })),
    ip: clientIp(request),
    userAgent: userAgentHeader(request)
  });
  reply.send({ data, message: "Libro de caja recalculado." });
};
