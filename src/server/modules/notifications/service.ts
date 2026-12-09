import "server-only";
import { enforce, type Access } from "@/server/platform/access";
import { markAllReadForMembership } from "./repository";

export async function markAllNotificationsRead(access: Access): Promise<{ updated: number }> {
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  return { updated: await markAllReadForMembership(access) };
}
