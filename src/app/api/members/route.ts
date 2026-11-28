import { route } from "@/lib/api";
import { isStaff } from "@/lib/permissions";
import { listMembers } from "@/services/users";

export const GET = route({}, async ({ user }) => ({ data: await listMembers(isStaff(user.role)) }));
