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
  if (!existingAdmin) {
    const passwordHash = await hashPassword(SYSTEM_ADMIN_DEFAULT_PASSWORD);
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
  }
}
