// backend/src/modules/loans/controller.ts
import type { FastifyReply, FastifyRequest } from "fastify";
import { clientIp, userAgentHeader, writeAuditLog } from "../../shared/audit.js";
import { parseOptionalPaginationQuery } from "../../shared/pagination.schema.js";
import { ensureActor } from "../../shared/request-actor.js";
import {
  calculateLoanSchema,
  createLoanSchema,
  loanIdParamsSchema,
  lateChargeParamsSchema,
  loanScheduleInterestParamsSchema,
  reverseLateChargeSchema,
  updateLoanStatusSchema,
  updateLoanTermsSchema
} from "./schema.js";
import * as lateChargeService from "./late-charges.service.js";
import * as loanService from "./service.js";

export const listLoansController = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const actor = ensureActor(request);
  const pagination = parseOptionalPaginationQuery(request.query);
  const qRaw = (request.query as Record<string, unknown> | undefined)?.q;
  const q = typeof qRaw === "string" ? qRaw.trim() : "";
  const body = await loanService.listLoans(actor.id, actor.roles, actor.businessId, pagination, q);
  reply.send(body);
};

export const calculateLoanController = async (
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> => {
  const input = calculateLoanSchema.parse(request.body);
  const result = loanService.calculateLoanPreview(input);
  reply.send({
    data: result,
    message: "Loan preview calculated."
  });
};

export const createLoanController = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const actor = ensureActor(request);
  const input = createLoanSchema.parse(request.body);
  const loan = await loanService.createLoan(input, actor.id, actor.roles, actor.businessId);
  await writeAuditLog({
    userId: actor.id,
    action: "LOAN_CREATE",
    resourceType: "loan",
    resourceId: loan.id,
    newValue: {
      routeId: loan.routeId,
      clientId: loan.clientId,
      principal: loan.principal,
      installmentCount: loan.installmentCount
    },
    ip: clientIp(request),
    userAgent: userAgentHeader(request)
  });
  reply.code(201).send({
    data: loan,
    message: "Loan created successfully."
  });
};

export const getLoanByIdController = async (
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> => {
  const actor = ensureActor(request);
  const { id } = loanIdParamsSchema.parse(request.params);
  const loan = await loanService.getLoanById(id, actor.id, actor.roles, actor.businessId);
  reply.send({
    data: loan
  });
};

export const updateLoanStatusController = async (
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> => {
  const actor = ensureActor(request);
  const { id } = loanIdParamsSchema.parse(request.params);
  const input = updateLoanStatusSchema.parse(request.body);
  const loan = await loanService.updateLoanStatus(
    id,
    input,
    actor.id,
    actor.roles,
    actor.businessId
  );
  reply.send({
    data: loan,
    message: "Loan status updated."
  });
};

export const getLoanScheduleController = async (
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> => {
  const actor = ensureActor(request);
  const { id } = loanIdParamsSchema.parse(request.params);
  const schedule = await loanService.getLoanSchedule(id, actor.id, actor.roles, actor.businessId);
  reply.send({
    data: schedule
  });
};

export const applyScheduleInterestController = async (
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> => {
  const actor = ensureActor(request);
  const { id, scheduleId } = loanScheduleInterestParamsSchema.parse(request.params);

  const updated = await loanService.applyInterestToSchedule(
    id,
    scheduleId,
    actor.id,
    actor.roles,
    actor.businessId
  );

  await writeAuditLog({
    userId: actor.id,
    action: "LATE_CHARGE_APPLY",
    resourceType: "late_charge",
    resourceId: updated.id,
    newValue: { loanId: id, scheduleId, type: updated.type, amount: updated.amount },
    ip: clientIp(request),
    userAgent: userAgentHeader(request)
  });

  reply.send({
    data: updated,
    message: "Recargo aplicado a la cuota."
  });
};

export const getLateChargesController = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const actor = ensureActor(request);
  const { id } = loanIdParamsSchema.parse(request.params);
  const data = await lateChargeService.getLateChargesOverview(id, actor.id, actor.roles, actor.businessId);
  reply.send({ data });
};

export const applyTermChargeController = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const actor = ensureActor(request);
  const { id } = loanIdParamsSchema.parse(request.params);
  const charge = await lateChargeService.applyTermLateCharge(id, actor.id, actor.roles, actor.businessId);
  await writeAuditLog({
    userId: actor.id,
    action: "LATE_CHARGE_APPLY",
    resourceType: "late_charge",
    resourceId: charge.id,
    newValue: { loanId: id, type: charge.type, periodNumber: charge.periodNumber, amount: charge.amount },
    ip: clientIp(request),
    userAgent: userAgentHeader(request)
  });
  reply.code(201).send({ data: charge, message: "Recargo por plazo vencido aplicado." });
};

export const reverseLateChargeController = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const actor = ensureActor(request);
  const { id, chargeId } = lateChargeParamsSchema.parse(request.params);
  const { reason } = reverseLateChargeSchema.parse(request.body);
  const charge = await lateChargeService.reverseLateCharge(id, chargeId, reason, actor.id, actor.roles, actor.businessId);
  await writeAuditLog({
    userId: actor.id,
    action: "LATE_CHARGE_REVERSE",
    resourceType: "late_charge",
    resourceId: charge.id,
    oldValue: { status: "ACTIVE", amount: charge.amount },
    newValue: { loanId: id, status: "REVERSED", reason },
    ip: clientIp(request),
    userAgent: userAgentHeader(request)
  });
  reply.send({ data: charge, message: "Recargo anulado." });
};

export const updateLoanTermsController = async (
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> => {
  const actor = ensureActor(request);
  const { id } = loanIdParamsSchema.parse(request.params);
  const input = updateLoanTermsSchema.parse(request.body);
  const loan = await loanService.updateLoanTerms(
    id,
    input,
    actor.id,
    actor.roles,
    actor.businessId
  );
  await writeAuditLog({
    userId: actor.id,
    action: "LOAN_TERMS_UPDATE",
    resourceType: "loan",
    resourceId: loan.id,
    newValue: {
      interestRatePercent: input.interestRate,
      frequency: input.frequency,
      installmentCount: input.installmentCount
    },
    ip: clientIp(request),
    userAgent: userAgentHeader(request)
  });
  reply.send({
    data: loan,
    message: "Loan terms updated."
  });
};

export const deleteLoanController = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
  const actor = ensureActor(request);
  const { id } = loanIdParamsSchema.parse(request.params);
  await loanService.deleteLoan(id, actor.id, actor.roles, actor.businessId);
  await writeAuditLog({
    userId: actor.id,
    action: "LOAN_DELETE",
    resourceType: "loan",
    resourceId: id,
    newValue: {},
    ip: clientIp(request),
    userAgent: userAgentHeader(request)
  });
  reply.code(204).send();
};
