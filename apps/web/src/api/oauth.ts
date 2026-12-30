import type {
  OAuthAuthorizeRequest,
  OAuthAuthorizeResponse,
  OAuthTokenSessionItem,
} from "@pc/shared";
import { apiRequest } from "./client.ts";

export async function authorizeOAuthClient(
  payload: OAuthAuthorizeRequest,
): Promise<OAuthAuthorizeResponse> {
  return apiRequest<OAuthAuthorizeResponse>("/api/oauth/authorize", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchOAuthTokens(): Promise<OAuthTokenSessionItem[]> {
  const res = await apiRequest<{ items: OAuthTokenSessionItem[] }>(
    "/api/oauth/tokens",
  );
  return res.items;
}

export async function revokeOAuthToken(id: string): Promise<void> {
  await apiRequest<void>(`/api/oauth/tokens/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
