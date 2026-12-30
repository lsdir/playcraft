import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import { PlaycraftApiError } from "@pc/sdk";
import {
  OAUTH_CLI_CLIENT_ID,
  OAUTH_DEFAULT_CLI_PERMISSIONS,
  type OAuthTokenResponse,
  type PermissionCode,
} from "@pc/shared";
import { normalizeBaseUrl } from "./credentials.js";

const DEFAULT_LOGIN_TIMEOUT_MS = 5 * 60 * 1_000;

export interface OAuthLoginOptions {
  readonly apiBaseUrl: string;
  readonly webBaseUrl?: string;
  readonly clientId?: string;
  readonly permissions?: readonly PermissionCode[];
  readonly deviceLabel?: string;
  readonly noOpen?: boolean;
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
  readonly openBrowser?: (url: string) => void;
  readonly onAuthorizeUrl?: (url: string) => void;
}

export function generatePkcePair(): {
  codeVerifier: string;
  codeChallenge: string;
} {
  const codeVerifier = randomBytes(48).toString("base64url");
  const codeChallenge = createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");
  return { codeVerifier, codeChallenge };
}

function defaultOpenBrowser(url: string): void {
  const platform = process.platform;
  let command: string;
  let args: string[];
  if (platform === "darwin") {
    command = "open";
    args = [url];
  } else if (platform === "win32") {
    command = "cmd";
    args = ["/c", "start", "", url];
  } else {
    command = "xdg-open";
    args = [url];
  }

  try {
    const child = spawn(command, args, {
      detached: true,
      stdio: "ignore",
    });
    child.on("error", () => {});
    child.unref();
  } catch {
    // Headless environment; user can open the printed URL manually.
  }
}

function renderCallbackHtml(title: string, description: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #f5f5f5; color: #1f1f1f; }
    .card { background: #fff; padding: 32px 36px; border-radius: 12px; box-shadow: 0 6px 24px rgba(0,0,0,0.08); max-width: 420px; text-align: center; }
    h1 { font-size: 20px; margin: 0 0 12px; }
    p { font-size: 14px; color: #595959; margin: 0; line-height: 1.6; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${title}</h1>
    <p>${description}</p>
  </div>
</body>
</html>`;
}

async function exchangeCodeForTokens(params: {
  apiBaseUrl: string;
  clientId: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
  fetchImpl: typeof globalThis.fetch;
}): Promise<OAuthTokenResponse> {
  const response = await params.fetchImpl(
    `${params.apiBaseUrl}/api/oauth/token`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        client_id: params.clientId,
        code: params.code,
        redirect_uri: params.redirectUri,
        code_verifier: params.codeVerifier,
      }),
    },
  );
  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : undefined;
  } catch {
    payload = text;
  }
  if (!response.ok) {
    const root =
      payload && typeof payload === "object"
        ? (payload as Record<string, unknown>)
        : {};
    const obj =
      root.error && typeof root.error === "object"
        ? (root.error as Record<string, unknown>)
        : root;
    throw new PlaycraftApiError({
      status: response.status,
      code: typeof obj.code === "string" ? obj.code : `HTTP_${response.status}`,
      message:
        typeof obj.message === "string"
          ? obj.message
          : `Token exchange failed (${response.status})`,
      traceId: response.headers.get("x-trace-id") ?? undefined,
      details: payload,
    });
  }
  return payload as OAuthTokenResponse;
}

export async function performOAuthLogin(
  options: OAuthLoginOptions,
): Promise<OAuthTokenResponse> {
  const apiBaseUrl = normalizeBaseUrl(options.apiBaseUrl);
  const webBaseUrl = normalizeBaseUrl(options.webBaseUrl ?? apiBaseUrl);
  const clientId = options.clientId?.trim() || OAUTH_CLI_CLIENT_ID;
  const permissions =
    options.permissions && options.permissions.length > 0
      ? options.permissions
      : OAUTH_DEFAULT_CLI_PERMISSIONS;
  const deviceLabel = (options.deviceLabel?.trim() || os.hostname()).slice(
    0,
    128,
  );
  const timeoutMs = options.timeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS;
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const openBrowser = options.openBrowser ?? defaultOpenBrowser;

  const { codeVerifier, codeChallenge } = generatePkcePair();
  const state = randomBytes(24).toString("base64url");

  const server = http.createServer();

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address() as AddressInfo;
  const redirectUri = `http://127.0.0.1:${address.port}/callback`;

  const authorizeUrl = new URL(`${webBaseUrl}/oauth/authorize`);
  authorizeUrl.searchParams.set("client_id", clientId);
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("code_challenge", codeChallenge);
  authorizeUrl.searchParams.set("code_challenge_method", "S256");
  authorizeUrl.searchParams.set("state", state);
  authorizeUrl.searchParams.set("scope", permissions.join(" "));
  if (deviceLabel) {
    authorizeUrl.searchParams.set("device_label", deviceLabel);
  }

  const authorizeUrlString = authorizeUrl.toString();

  const callbackResult = await new Promise<{ code: string }>(
    (resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        server.close();
        server.closeIdleConnections();
        server.unref();
        fn();
      };

      const sendResponseAndFinish = (
        res: http.ServerResponse,
        statusCode: number,
        html: string,
        fn: () => void,
      ) => {
        res.writeHead(statusCode, {
          "content-type": "text/html; charset=utf-8",
          connection: "close",
        });
        res.end(html, () => finish(fn));
      };

      const timer = setTimeout(() => {
        finish(() =>
          reject(new Error("等待浏览器授权超时，请重新执行 playcraft login")),
        );
      }, timeoutMs);

      server.on("request", (req, res) => {
        const parsed = new URL(
          req.url ?? "/",
          `http://127.0.0.1:${address.port}`,
        );
        if (parsed.pathname !== "/callback") {
          res.writeHead(404, {
            "content-type": "text/plain; charset=utf-8",
            connection: "close",
          });
          res.end("Not Found");
          return;
        }

        const returnedState = parsed.searchParams.get("state") ?? "";
        const errorParam = parsed.searchParams.get("error");
        const code = parsed.searchParams.get("code") ?? "";

        if (returnedState !== state) {
          sendResponseAndFinish(
            res,
            400,
            renderCallbackHtml(
              "授权校验失败",
              "回调 state 参数不匹配，请回到终端重试。",
            ),
            () => reject(new Error("OAuth 回调 state 校验失败")),
          );
          return;
        }

        if (errorParam) {
          sendResponseAndFinish(
            res,
            200,
            renderCallbackHtml("已取消授权", "你可以关闭此页面并回到终端。"),
            () => reject(new Error(`用户拒绝或取消了授权：${errorParam}`)),
          );
          return;
        }

        if (!code) {
          sendResponseAndFinish(
            res,
            400,
            renderCallbackHtml("授权失败", "回调中缺少授权码，请重新登录。"),
            () => reject(new Error("OAuth 回调缺少 code 参数")),
          );
          return;
        }

        sendResponseAndFinish(
          res,
          200,
          renderCallbackHtml(
            "Playcraft CLI 授权成功",
            "凭证已回传至终端，你现在可以关闭此浏览器标签页。",
          ),
          () => resolve({ code }),
        );
      });

      options.onAuthorizeUrl?.(authorizeUrlString);
      if (!options.noOpen) {
        openBrowser(authorizeUrlString);
      }
    },
  );

  return exchangeCodeForTokens({
    apiBaseUrl,
    clientId,
    code: callbackResult.code,
    redirectUri,
    codeVerifier,
    fetchImpl,
  });
}
