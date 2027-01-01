import { redactSecretString, redactSecretValue } from "@pc/shared";
import { describe, expect, it } from "vitest";
import { SecretBox } from "../model/crypto.ts";
import { InMemoryVariableRepository } from "./in-memory-repository.ts";
import { VariableService, resolveConnectorVariables } from "./service.ts";

describe("VariableService & placeholder resolution", () => {
  const createService = () =>
    new VariableService(
      new InMemoryVariableRepository(),
      new SecretBox("unit-test-encryption-secret-32b"),
    );

  it("manages apps and variables with encryption, masking, tenant isolation, and reserved code rejection", async () => {
    const service = createService();

    // Reject reserved code "input"
    await expect(
      service.createApp("t1", "admin", {
        code: "input",
        name: "Invalid",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    const app = await service.createApp("t1", "admin", {
      code: "feishu",
      name: "飞书机器人",
      description: "通知凭证",
    });

    // Duplicate code rejected
    await expect(
      service.createApp("t1", "admin", { code: "feishu", name: "重复" }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Other tenant cannot see or access t1's app
    const t2Apps = await service.listApps("t2", {});
    expect(t2Apps.total).toBe(0);
    await expect(service.getApp("t2", app.id)).rejects.toMatchObject({
      statusCode: 404,
    });

    // Create plain and encrypted variables
    const plain = await service.createVariable("t1", app.id, "admin", {
      key: "BASE_URL",
      encrypted: false,
      value: "https://open.feishu.cn",
      description: "网关地址",
    });
    expect(plain.value).toBe("https://open.feishu.cn");
    expect(plain.encrypted).toBe(false);

    const secret = await service.createVariable("t1", app.id, "admin", {
      key: "APP_SECRET",
      encrypted: true,
      value: "super-secret-token-123",
      description: "应用密钥",
    });
    expect(secret.encrypted).toBe(true);
    expect(secret.value).toBeNull();
    expect(secret.hasValue).toBe(true);

    // Updating description with blank value preserves encrypted secret
    const updatedSecret = await service.updateVariable(
      "t1",
      app.id,
      secret.id,
      "admin",
      {
        value: "",
        description: "已更新说明",
      },
    );
    expect(updatedSecret.value).toBeNull();
    expect(updatedSecret.description).toBe("已更新说明");

    // Unencrypting without providing a new value (omitted OR empty string) fails loudly
    await expect(
      service.updateVariable("t1", app.id, secret.id, "admin", {
        encrypted: false,
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      service.updateVariable("t1", app.id, secret.id, "admin", {
        encrypted: false,
        value: "",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    // Resolve for execution returns decrypted nested object + secretValues list
    const resolved = await service.resolveForExecution("t1");
    expect(resolved.variables).toEqual({
      feishu: {
        BASE_URL: "https://open.feishu.cn",
        APP_SECRET: "super-secret-token-123",
      },
    });
    expect(resolved.secretValues).toEqual(["super-secret-token-123"]);

    // Secret redaction works for strings and nested objects
    expect(
      redactSecretString(
        "Authorization: Bearer super-secret-token-123",
        resolved.secretValues,
      ),
    ).toBe("Authorization: Bearer ***");
    expect(
      redactSecretValue(
        { token: "super-secret-token-123", ok: true },
        resolved.secretValues,
      ),
    ).toEqual({ token: "***", ok: true });

    // Connector placeholder resolution preserves {{input.*}} and resolves {{app.KEY}}
    const cfg = resolveConnectorVariables(
      {
        method: "POST",
        url: "{{feishu.BASE_URL}}/open-apis/im/v1/messages",
        headers: [
          {
            key: "Authorization",
            value: "Bearer {{feishu.APP_SECRET}}",
            enabled: true,
          },
          {
            key: "X-Disabled",
            value: "{{missing.KEY}}",
            enabled: false,
          },
        ],
        query: [],
        bodyType: "json",
        body: '{"text":"{{input.message}}"}',
        timeoutMs: 5000,
      },
      resolved.variables,
    );
    expect(cfg.url).toBe("https://open.feishu.cn/open-apis/im/v1/messages");
    expect(cfg.headers[0]?.value).toBe("Bearer super-secret-token-123");
    expect(cfg.body).toBe('{"text":"{{input.message}}"}');

    // Missing variable throws VARIABLE_NOT_FOUND
    expect(() =>
      resolveConnectorVariables(
        {
          method: "GET",
          url: "{{feishu.UNKNOWN_KEY}}",
          headers: [],
          query: [],
          bodyType: "none",
          body: "",
          timeoutMs: 5000,
        },
        resolved.variables,
      ),
    ).toThrow(/VARIABLE_NOT_FOUND|不存在/);

    // Relaxed key format allows lowercase, dots, hyphens, underscores, digits — rejects CJK
    const dotted = await service.createVariable("t1", app.id, "admin", {
      key: "api.v2-endpoint_1",
      encrypted: false,
      value: "https://example.com/v2",
    });
    expect(dotted.key).toBe("api.v2-endpoint_1");
    await expect(
      service.createVariable("t1", app.id, "admin", {
        key: "中文键",
        encrypted: false,
        value: "bad",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    // Deleting app cascades variables
    await service.deleteApp("t1", app.id);
    const afterDelete = await service.resolveForExecution("t1");
    expect(afterDelete.variables).toEqual({});
  });
});
