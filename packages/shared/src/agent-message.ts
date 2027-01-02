import type { PortalAgentCard } from "./portal-agent.js";

export const AGENT_MESSAGE_ROLES = ["user", "assistant", "system"] as const;
export type AgentMessageRole = (typeof AGENT_MESSAGE_ROLES)[number];

export interface AgentMessageMetadata {
  providerId?: string;
  modelId?: string;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  durationMs?: number;
  cards?: PortalAgentCard[];
}

export interface AgentMessageItem {
  id: string;
  targetType: string;
  targetId: string;
  scope: string;
  role: AgentMessageRole;
  content: string;
  metadata?: AgentMessageMetadata | null;
  createdBy: string;
  createdAt: string;
}
