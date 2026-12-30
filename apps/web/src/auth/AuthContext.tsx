import { type AuthUser, type PermissionCode, isSystemAdmin } from "@pc/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useMemo,
} from "react";
import {
  fetchCurrentUser,
  logout as logoutApi,
  switchTenant as switchTenantApi,
} from "../api/auth.ts";

export const AUTH_ME_QUERY_KEY = ["auth", "me"] as const;

export interface AuthContextValue {
  readonly user: AuthUser | null;
  readonly isLoading: boolean;
  setUser(user: AuthUser | null): void;
  hasPermission(code: PermissionCode): boolean;
  switchTenant(tenantId: string): Promise<AuthUser>;
  logout(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: AUTH_ME_QUERY_KEY,
    queryFn: fetchCurrentUser,
    retry: false,
  });

  const user = query.data ?? null;

  const setUser = useCallback(
    (nextUser: AuthUser | null) => {
      queryClient.setQueryData(AUTH_ME_QUERY_KEY, nextUser);
    },
    [queryClient],
  );

  const hasPermission = useCallback(
    (code: PermissionCode) => {
      if (!user) return false;
      if (isSystemAdmin(user.username)) return true;
      return user.permissions.includes(code);
    },
    [user],
  );

  const switchTenant = useCallback(
    async (tenantId: string) => {
      const { user: nextUser } = await switchTenantApi(tenantId);
      await queryClient.cancelQueries();
      queryClient.setQueryData(AUTH_ME_QUERY_KEY, nextUser);
      queryClient.removeQueries({
        predicate: (q) => q.queryKey[0] !== "auth",
      });
      return nextUser;
    },
    [queryClient],
  );

  const logout = useCallback(async () => {
    try {
      await logoutApi();
    } finally {
      await queryClient.cancelQueries();
      queryClient.setQueryData(AUTH_ME_QUERY_KEY, null);
      queryClient.removeQueries({
        predicate: (q) => q.queryKey[0] !== "auth",
      });
    }
  }, [queryClient]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading: query.isLoading,
      setUser,
      hasPermission,
      switchTenant,
      logout,
    }),
    [user, query.isLoading, setUser, hasPermission, switchTenant, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
