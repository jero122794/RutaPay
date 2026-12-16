// backend/src/modules/clients/service.ts
import { BusinessError } from "../../shared/business-error.js";
import bcrypt from "bcryptjs";
import type { PaginationQuery } from "../../shared/pagination.schema.js";
import { slicePage } from "../../shared/pagination.schema.js";
import { prisma } from "../../shared/prisma.js";
import { sanitizePlainText } from "../../shared/sanitize.js";
import type { CreateClientInput, UpdateClientInput } from "./schema.js";

interface ClientView {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  description: string | null;
  documentId: string | null;
  isActive: boolean;
  /** True when a password is set; user can sign in with document or email + password. */
  canLoginApp: boolean;
  routeId: string;
  routeName: string;
  managerId: string;
  managerName: string;
  createdAt: Date;
  updatedAt: Date;
}

const toClientViewById = async (clientId: string): Promise<ClientView> => {
  const routeClient = await prisma.routeClient.findFirst({
    where: { clientId },
    include: {
      route: true
    }
  });

  const client = await prisma.user.findUnique({
    where: { id: clientId }
  });

  if (!client || !routeClient) {
    throw new BusinessError("Client not found.");
  }

  const managerUser = await prisma.user.findUnique({
    where: { id: routeClient.route.managerId },
    select: { id: true, name: true }
  });

  if (!managerUser) {
    throw new BusinessError("Route manager not found.");
  }

  return {
    id: client.id,
    name: client.name,
    email: client.email,
    phone: client.phone,
    address: client.address,
    description: client.description,
    documentId: client.documentId,
    isActive: client.isActive,
    canLoginApp: Boolean(client.passwordHash),
    routeId: routeClient.routeId,
    routeName: routeClient.route.name,
    managerId: routeClient.route.managerId,
    managerName: managerUser.name,
    createdAt: client.createdAt,
    updatedAt: client.updatedAt
  };
};

const ensureRouteManagerAccess = async (
  routeId: string,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<void> => {
  const route = await prisma.route.findUnique({
    where: { id: routeId }
  });

  if (!route) {
    throw new BusinessError("Route not found.");
  }

  const isSuper = actorRoles.includes("SUPER_ADMIN");
  const isAdmin = actorRoles.includes("ADMIN") && !isSuper;

  if (isSuper) {
    return;
  }

  if (isAdmin) {
    if (!actorBusinessId || route.businessId !== actorBusinessId) {
      throw new BusinessError("You do not have access to this route.");
    }
    return;
  }

  const isOwnerManager = actorRoles.includes("ROUTE_MANAGER") && route.managerId === actorId;
  if (!isOwnerManager) {
    throw new BusinessError("You do not have access to this route.");
  }
};

export const listClients = async (
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null,
  pagination: PaginationQuery | null,
  q: string
): Promise<{ data: ClientView[]; total: number; page: number; limit: number }> => {
  const isSuper = actorRoles.includes("SUPER_ADMIN");
  const isAdmin = actorRoles.includes("ADMIN") && !isSuper;

  const routeFilter = isSuper
    ? {}
    : isAdmin
      ? actorBusinessId
        ? { route: { businessId: actorBusinessId } }
        : { route: { id: { in: [] } } }
      : {
          route: {
            managerId: actorId
          }
        };

  const term = q.trim();
  const clientIdFilter =
    term.length >= 1
      ? {
          clientId: {
            in: (
              await prisma.user.findMany({
                where: {
                  OR: [
                    { name: { contains: term, mode: "insensitive" } },
                    { documentId: { contains: term, mode: "insensitive" } },
                    { email: { contains: term, mode: "insensitive" } }
                  ]
                },
                select: { id: true },
                take: 200
              })
            ).map((u) => u.id)
          }
        }
      : {};

  const where = { AND: [routeFilter, clientIdFilter] };
  const total = await prisma.routeClient.count({ where });

  const orderBy = { route: { createdAt: "desc" as const } };

  const routeClients = pagination
    ? await prisma.routeClient.findMany({
        where,
        include: { route: true },
        orderBy,
        skip: Math.max(0, (pagination.page - 1) * pagination.limit),
        take: pagination.limit
      })
    : await prisma.routeClient.findMany({
        where,
        include: { route: true },
        orderBy
      });

  const clientIds = routeClients.map((item) => item.clientId);
  const managerIds = Array.from(new Set(routeClients.map((item) => item.route.managerId)));
  const users = await prisma.user.findMany({
    where: { id: { in: clientIds } }
  });
  const managerUsers = await prisma.user.findMany({
    where: { id: { in: managerIds } },
    select: { id: true, name: true }
  });

  const userMap = new Map(users.map((user) => [user.id, user]));
  const managerNameById = new Map(managerUsers.map((u) => [u.id, u.name]));

  const clientRole = await prisma.role.findUnique({ where: { name: "CLIENT" } });
  if (!clientRole) {
    return { data: [], total: 0, page: 1, limit: 0 };
  }

  const clientRoleRows = await prisma.userRole.findMany({
    where: {
      userId: { in: clientIds },
      roleId: clientRole.id
    },
    select: { userId: true }
  });
  const clientUserIds = new Set(clientRoleRows.map((row) => row.userId));

  const result: ClientView[] = [];

  for (const item of routeClients) {
    const client = userMap.get(item.clientId);
    if (!client || !clientUserIds.has(client.id)) {
      continue;
    }
    result.push({
      id: client.id,
      name: client.name,
      email: client.email,
      phone: client.phone,
      address: client.address,
      description: client.description,
      documentId: client.documentId,
      isActive: client.isActive,
      canLoginApp: Boolean(client.passwordHash),
      routeId: item.routeId,
      routeName: item.route.name,
      managerId: item.route.managerId,
      managerName: managerNameById.get(item.route.managerId) ?? item.route.managerId,
      createdAt: client.createdAt,
      updatedAt: client.updatedAt
    });
  }

  if (!pagination) {
    return { data: result, total, page: 1, limit: total };
  }
  return { data: result, total, page: pagination.page, limit: pagination.limit };
};

export const createClient = async (
  input: CreateClientInput,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<ClientView> => {
  await ensureRouteManagerAccess(input.routeId, actorId, actorRoles, actorBusinessId);

  const route = await prisma.route.findUnique({
    where: { id: input.routeId }
  });
  if (!route) {
    throw new BusinessError("Route not found.");
  }

  const emailNormalized = input.email?.trim() ? input.email.trim().toLowerCase() : null;

  if (emailNormalized) {
    const existingByEmail = await prisma.user.findUnique({ where: { email: emailNormalized } });
    if (existingByEmail) {
      throw new BusinessError("Email already exists.");
    }
  }
  const existingDocument = await prisma.user.findFirst({
    where: { documentId: input.documentId }
  });
  if (existingDocument) {
    throw new BusinessError("Document already exists.");
  }

  const clientRole = await prisma.role.findUnique({
    where: { name: "CLIENT" }
  });

  if (!clientRole) {
    throw new BusinessError("CLIENT role does not exist.");
  }

  let address: string | null = null;
  if (input.address !== undefined && input.address.trim() !== "") {
    address = sanitizePlainText(input.address) ?? null;
  }
  let description: string | null = null;
  if (input.description !== undefined && input.description.trim() !== "") {
    description = sanitizePlainText(input.description) ?? null;
  }

  const passwordHash = input.password?.trim()
    ? await bcrypt.hash(input.password, 12)
    : null;

  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        name: input.name,
        email: emailNormalized,
        phone: input.phone,
        address,
        description,
        documentId: input.documentId,
        passwordHash,
        businessId: route.businessId ?? null
      }
    });

    await tx.userRole.create({
      data: {
        userId: user.id,
        roleId: clientRole.id
      }
    });

    await tx.routeClient.create({
      data: {
        routeId: input.routeId,
        clientId: user.id
      }
    });

    return user;
  });

  return toClientViewById(created.id);
};

export const getClientById = async (
  id: string,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<ClientView> => {
  const client = await toClientViewById(id);
  const isSuper = actorRoles.includes("SUPER_ADMIN");
  const isAdmin = actorRoles.includes("ADMIN") && !isSuper;
  const isOwnerManager = actorRoles.includes("ROUTE_MANAGER") && client.managerId === actorId;

  if (isAdmin) {
    const route = await prisma.route.findUnique({
      where: { id: client.routeId },
      select: { businessId: true }
    });
    if (!actorBusinessId || !route || route.businessId !== actorBusinessId) {
      throw new BusinessError("You do not have access to this client.");
    }
  } else if (!isSuper && !isOwnerManager) {
    throw new BusinessError("You do not have access to this client.");
  }

  return client;
};

export const updateClient = async (
  id: string,
  input: UpdateClientInput,
  actorId: string,
  actorRoles: string[],
  actorBusinessId: string | null
): Promise<ClientView> => {
  const current = await getClientById(id, actorId, actorRoles, actorBusinessId);

  if (input.email !== undefined) {
    const nextEmail = input.email.trim() === "" ? null : input.email.trim().toLowerCase();
    if (nextEmail) {
      const existingEmailOwner = await prisma.user.findFirst({
        where: {
          email: nextEmail,
          id: { not: current.id }
        },
        select: { id: true }
      });
      if (existingEmailOwner) {
        throw new BusinessError("Email already exists.");
      }
    }
  }

  if (input.documentId) {
    const existingDocumentOwner = await prisma.user.findFirst({
      where: {
        documentId: input.documentId,
        id: { not: current.id }
      },
      select: { id: true }
    });
    if (existingDocumentOwner) {
      throw new BusinessError("Document already exists.");
    }
  }

  const passwordHashUpdate =
    input.password !== undefined && input.password.trim() !== ""
      ? await bcrypt.hash(input.password, 12)
      : undefined;

  await prisma.user.update({
    where: { id: current.id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.email !== undefined
        ? { email: input.email.trim() === "" ? null : input.email.trim().toLowerCase() }
        : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      ...(input.address !== undefined
        ? {
            address:
              input.address.trim() === "" ? null : sanitizePlainText(input.address) ?? null
          }
        : {}),
      ...(input.description !== undefined
        ? {
            description:
              input.description.trim() === ""
                ? null
                : sanitizePlainText(input.description) ?? null
          }
        : {}),
      ...(input.documentId !== undefined ? { documentId: input.documentId } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(passwordHashUpdate !== undefined ? { passwordHash: passwordHashUpdate } : {})
    }
  });

  return toClientViewById(current.id);
};
