import type {
  AuthResponse,
  ChangePasswordRequest,
  LoginRequest,
  UpdateProfileRequest,
} from "@pc/shared";
import { ApiError, apiRequest } from "./client.ts";

export async function fetchCurrentUser(): Promise<AuthResponse["user"] | null> {
  try {
    const data = await apiRequest<AuthResponse>("/api/auth/me");
    return data.user;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      return null;
    }
    throw error;
  }
}

export async function login(payload: LoginRequest): Promise<AuthResponse> {
  return apiRequest<AuthResponse>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function logout(): Promise<void> {
  await apiRequest<{ ok: true }>("/api/auth/logout", {
    method: "POST",
  });
}

export async function updateProfile(
  payload: UpdateProfileRequest,
): Promise<AuthResponse> {
  return apiRequest<AuthResponse>("/api/auth/me", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function uploadAvatar(file: File): Promise<AuthResponse> {
  const formData = new FormData();
  formData.append("file", file);
  return apiRequest<AuthResponse>("/api/auth/me/avatar", {
    method: "POST",
    body: formData,
  });
}

export async function changePassword(
  payload: ChangePasswordRequest,
): Promise<AuthResponse> {
  return apiRequest<AuthResponse>("/api/auth/change-password", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function switchTenant(tenantId: string): Promise<AuthResponse> {
  return apiRequest<AuthResponse>("/api/auth/switch-tenant", {
    method: "POST",
    body: JSON.stringify({ tenantId }),
  });
}
