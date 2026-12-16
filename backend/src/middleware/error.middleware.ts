// backend/src/middleware/error.middleware.ts
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { env } from "../shared/env.js";

export const errorHandler = (
  error: FastifyError,
  request: FastifyRequest,
  reply: FastifyReply
): void => {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2021" || error.code === "P2022") {
      reply.code(503).send({
        statusCode: 503,
        error: "Service Unavailable",
        message:
          "La base de datos no tiene el esquema actualizado. En la carpeta backend ejecuta `npx prisma db push` (o `prisma migrate deploy`) y reinicia el servidor."
      });
      return;
    }
  }

  if (error instanceof ZodError) {
    reply.code(400).send({
      statusCode: 400,
      error: "Bad Request",
      message: "Validation error.",
      details: error.flatten()
    });
    return;
  }

  if (error instanceof TypeError && String(error.message).includes("findUnique")) {
    reply.code(503).send({
      statusCode: 503,
      error: "Service Unavailable",
      message:
        "Cliente Prisma desactualizado o servidor sin reiniciar. En backend: `npx prisma generate`, luego reinicia el API."
    });
    return;
  }

  const statusCode = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;

  if (statusCode >= 500) {
    request.log.error({ err: error }, "Unhandled error");
  }

  // Never leak internal details (SQL, stack-ish messages) of unexpected faults in production.
  const message =
    statusCode >= 500 && env.NODE_ENV === "production"
      ? "Ocurrió un error inesperado. Intenta de nuevo; si persiste, contacta al administrador."
      : error.message || "Unexpected error.";

  reply.code(statusCode).send({
    statusCode,
    error: statusCode >= 500 ? "Internal Server Error" : error.name,
    message
  });
};
