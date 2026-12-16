import {
  type CreateModelProviderRequest,
  MODEL_PROTOCOLS,
  MODEL_TYPES,
  type ModelOptionGroup,
  type ModelProviderItem,
  type PaginatedResult,
  type RemoteModelItem,
  type SaveModelProviderResponse,
  type TestModelRequest,
  type TestModelResponse,
  type UpdateModelProviderRequest,
} from "@af/shared";
import type { FastifyInstance } from "fastify";
import { type AuthGuards, requireTenantId } from "../auth/guards.ts";
import { AppError } from "../errors.ts";
import type { ModelService } from "../model/service.ts";

export interface ModelRoutesOptions {
  readonly modelService: ModelService;
  readonly guards: AuthGuards;
}

export function registerModelRoutes(
  app: FastifyInstance,
  options: ModelRoutesOptions,
): void {
  const { modelService, guards } = options;

  app.get<{ Querystring: { modelType?: string } }>(
    "/api/models/options",
    { preHandler: guards.requireActiveSession },
    async (request): Promise<{ groups: ModelOptionGroup[] }> => {
      const tenantId = requireTenantId(request);
      const modelType = parseOptionalEnum(
        request.query.modelType,
        MODEL_TYPES,
        "INVALID_MODEL_TYPE",
        "非法的模型类型筛选值",
      );
      const groups = await modelService.listModelOptions(tenantId, {
        modelType,
      });
      return { groups };
    },
  );

  app.get<{
    Querystring: {
      name?: string;
      protocol?: string;
      enabled?: string;
      page?: string;
      pageSize?: string;
    };
  }>(
    "/api/admin/model-providers",
    { preHandler: guards.requirePermission("model:read") },
    async (request): Promise<PaginatedResult<ModelProviderItem>> => {
      const tenantId = requireTenantId(request);
      const { name, protocol, enabled, page, pageSize } = request.query;
      return modelService.listProviders(tenantId, {
        name,
        protocol: parseOptionalEnum(
          protocol,
          MODEL_PROTOCOLS,
          "INVALID_MODEL_PROTOCOL",
          "不支持的模型协议类型",
        ),
        enabled: parseOptionalBoolean(enabled),
        page: page ? Number(page) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
      });
    },
  );

  app.post<{ Body: CreateModelProviderRequest }>(
    "/api/admin/model-providers",
    {
      preHandler: guards.requirePermission("model:write"),
      config: {
        audit: {
          action: "model_provider.create",
          saveRequest: true,
          saveResponse: false,
          redactRequest: ["apiKey"],
        },
      },
    },
    async (request, reply): Promise<SaveModelProviderResponse> => {
      const tenantId = requireTenantId(request);
      const result = await modelService.createProvider(
        tenantId,
        request.body ?? ({} as CreateModelProviderRequest),
      );
      return reply.status(201).send(result);
    },
  );

  app.patch<{ Params: { id: string }; Body: UpdateModelProviderRequest }>(
    "/api/admin/model-providers/:id",
    {
      preHandler: guards.requirePermission("model:write"),
      config: {
        audit: {
          action: "model_provider.update",
          saveRequest: true,
          saveResponse: false,
          redactRequest: ["apiKey"],
        },
      },
    },
    async (request): Promise<SaveModelProviderResponse> => {
      const tenantId = requireTenantId(request);
      return modelService.updateProvider(
        tenantId,
        request.params.id,
        request.body ?? ({} as UpdateModelProviderRequest),
      );
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/admin/model-providers/:id",
    {
      preHandler: guards.requirePermission("model:write"),
      config: {
        audit: {
          action: "model_provider.delete",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<{ ok: true }> => {
      const tenantId = requireTenantId(request);
      await modelService.deleteProvider(tenantId, request.params.id);
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/admin/model-providers/:id/fetch-models",
    { preHandler: guards.requirePermission("model:write") },
    async (request): Promise<{ models: RemoteModelItem[] }> => {
      const tenantId = requireTenantId(request);
      const models = await modelService.fetchRemoteModels(
        tenantId,
        request.params.id,
      );
      return { models };
    },
  );

  app.post<{ Params: { id: string }; Body: TestModelRequest }>(
    "/api/admin/model-providers/:id/test",
    {
      preHandler: guards.requirePermission("model:write"),
      config: {
        audit: {
          action: "model_provider.test",
          saveRequest: true,
          saveResponse: true,
        },
      },
    },
    async (request): Promise<TestModelResponse> => {
      const tenantId = requireTenantId(request);
      return modelService.testModel(
        tenantId,
        request.params.id,
        request.body?.modelId ?? "",
      );
    },
  );
}

function parseOptionalBoolean(raw: string | undefined): boolean | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  throw new AppError(400, "INVALID_ENABLED_FILTER", "非法的启用状态筛选值");
}

function parseOptionalEnum<T extends string>(
  raw: string | undefined,
  allowed: readonly T[],
  errorCode: string,
  errorMessage: string,
): T | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  if (!allowed.includes(trimmed as T)) {
    throw new AppError(400, errorCode, errorMessage);
  }
  return trimmed as T;
}
