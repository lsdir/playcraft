import { PERMISSION_CATALOG, SYSTEM_ADMIN_USERNAME } from "@af/shared";
import { hashPassword } from "./password.ts";
import type { AuthRepository } from "./repository.ts";

export const SYSTEM_ADMIN_DEFAULT_PASSWORD = "admin123";

export async function bootstrapAuthData(repo: AuthRepository): Promise<void> {
  await repo.upsertPermissions(
    PERMISSION_CATALOG.map((item) => ({
      code: item.code,
      description: item.description,
    })),
  );

  const existingAdmin = await repo.findUserByUsername(SYSTEM_ADMIN_USERNAME);
  if (existingAdmin) {
    return;
  }

  const passwordHash = await hashPassword(SYSTEM_ADMIN_DEFAULT_PASSWORD);
  try {
    await repo.createUser({
      username: SYSTEM_ADMIN_USERNAME,
      nickName: "系统管理员",
      email: "",
      avatar: "",
      passwordHash,
      status: "active",
      resetPassword: true,
      roleIds: [],
    });
  } catch (error) {
    if (!isUniqueViolationError(error)) {
      throw error;
    }
    const racedAdmin = await repo.findUserByUsername(SYSTEM_ADMIN_USERNAME);
    if (!racedAdmin) {
      throw error;
    }
  }
}

function isUniqueViolationError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const direct = (error as { code?: unknown }).code;
  if (direct === "23505") return true;
  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    return (cause as { code?: unknown }).code === "23505";
  }
  return false;
}
