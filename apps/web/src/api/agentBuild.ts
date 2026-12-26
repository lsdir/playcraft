import type {
  AgentBuildClarifyRequest,
  AgentBuildClarifyResponse,
  AgentBuildJobDetail,
  AgentBuildRetryRequest,
  AgentBuildStartRequest,
  AgentBuildTargetType,
  ConnectorDetail,
  PlaybookDetail,
} from "@pc/shared";
import { apiRequest } from "./client.ts";

export async function clarifyAgentBuild(
  targetType: AgentBuildTargetType,
  payload: AgentBuildClarifyRequest,
): Promise<AgentBuildClarifyResponse> {
  const path =
    targetType === "playbook"
      ? "/api/playbooks/agent-build/clarify"
      : "/api/connectors/agent-build/clarify";
  return apiRequest<AgentBuildClarifyResponse>(path, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function startPlaybookAgentBuild(
  payload: AgentBuildStartRequest,
): Promise<{ playbook: PlaybookDetail; job: AgentBuildJobDetail }> {
  return apiRequest<{ playbook: PlaybookDetail; job: AgentBuildJobDetail }>(
    "/api/playbooks/agent-build/start",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export async function startConnectorAgentBuild(
  payload: AgentBuildStartRequest,
): Promise<{ connector: ConnectorDetail; job: AgentBuildJobDetail }> {
  return apiRequest<{ connector: ConnectorDetail; job: AgentBuildJobDetail }>(
    "/api/connectors/agent-build/start",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export async function fetchAgentBuildJob(
  jobId: string,
): Promise<AgentBuildJobDetail> {
  return apiRequest<AgentBuildJobDetail>(
    `/api/agent-build-jobs/${encodeURIComponent(jobId)}`,
  );
}

export async function cancelAgentBuildJob(
  jobId: string,
): Promise<AgentBuildJobDetail> {
  return apiRequest<AgentBuildJobDetail>(
    `/api/agent-build-jobs/${encodeURIComponent(jobId)}/cancel`,
    { method: "POST" },
  );
}

export async function retryAgentBuildJob(
  jobId: string,
  payload?: AgentBuildRetryRequest,
): Promise<AgentBuildJobDetail> {
  return apiRequest<AgentBuildJobDetail>(
    `/api/agent-build-jobs/${encodeURIComponent(jobId)}/retry`,
    {
      method: "POST",
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    },
  );
}
