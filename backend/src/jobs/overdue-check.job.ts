// backend/src/jobs/overdue-check.job.ts
import cron from "node-cron";
import { prisma } from "../shared/prisma.js";
import { sendPushToUser } from "../modules/notifications/service.js";
import { bogotaDayBoundsUtc, bogotaYmdFromUtcDate, getBogotaTodayYmd } from "../shared/bogota-day.js";

export const registerOverdueCheckJob = (): void => {
  // Runs at 00:05 Bogotá. An installment is overdue only once its due DAY is over:
  // due dates are stored as Bogotá midnight (05:00 UTC), so comparing against "now"
  // flagged installments as OVERDUE on the very morning they were due.
  cron.schedule("5 0 * * *", async (): Promise<void> => {
    const startOfTodayBogota = bogotaDayBoundsUtc(getBogotaTodayYmd()).start;

    const dueToUpdate = await prisma.paymentSchedule.findMany({
      where: {
        status: { in: ["PENDING", "PARTIAL"] },
        dueDate: { lt: startOfTodayBogota }
      },
      select: {
        id: true,
        dueDate: true,
        loan: {
          select: {
            clientId: true,
            managerId: true
          }
        }
      }
    });

    if (dueToUpdate.length === 0) return;

    const ids = dueToUpdate.map((x) => x.id);
    await prisma.paymentSchedule.updateMany({
      where: { id: { in: ids } },
      data: { status: "OVERDUE" }
    });

    // Notify both client and route manager.
    // allSettled: one failing push subscription must not abort the rest.
    await Promise.allSettled(
      dueToUpdate.map(async (item) => {
        const body = `Cuota vencida el ${bogotaYmdFromUtcDate(item.dueDate)}.`;
        await Promise.all([
          sendPushToUser(item.loan.clientId, { title: "Cuota vencida", body, data: { id: item.id } }),
          sendPushToUser(item.loan.managerId, { title: "Cuota vencida", body, data: { id: item.id } })
        ]);
      })
    );
  }, { timezone: "America/Bogota" });
};

