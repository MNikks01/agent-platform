import {
  roleHasPermission,
  type AgentEvaluations,
  type AgentSettings,
  type Permission,
} from '@platform/contracts';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import {
  api,
  type Agent,
  type Approval,
  type AlertOverview,
  type Integration,
  type Page,
  type PerformanceSummary,
  type UsageSummary,
  type Workspace,
} from './api.ts';

export const useWorkspaceId = () => useParams<{ workspaceId: string }>().workspaceId;

export const useWorkspaces = () =>
  useQuery({
    queryKey: ['workspaces'],
    queryFn: () => api<Page<Workspace>>('GET', '/workspaces?limit=100'),
  });

export function useWorkspace() {
  const id = useWorkspaceId();
  return useQuery({
    queryKey: ['workspace', id],
    queryFn: () => api<{ data: Workspace }>('GET', `/workspaces/${id}`),
    select: ({ data }) => data,
  });
}

/** Hides what the server would refuse. The server decides; this only avoids dead buttons. */
export function useCan(permission: Permission): boolean {
  const { data } = useWorkspace();
  return data ? roleHasPermission(data.role, permission) : false;
}

/** Only agents this person's role may start. The server checks again. */
export function useAgents() {
  const { data: workspace } = useWorkspace();
  return useQuery({
    queryKey: ['agents'],
    queryFn: () => api<{ data: Agent[] }>('GET', '/agents'),
    select: ({ data }) =>
      data.filter(
        ({ readPermission }) => !workspace || roleHasPermission(workspace.role, readPermission),
      ),
    staleTime: Infinity,
  });
}

export function usePendingApprovals() {
  const id = useWorkspaceId();
  return useQuery({
    queryKey: ['approvals', id, 'PENDING'],
    queryFn: () =>
      api<Page<Approval>>('GET', `/workspaces/${id}/approvals?status=PENDING&limit=100`),
    select: ({ data }) => data,
    refetchInterval: 10_000,
  });
}

export function useAgentName() {
  const { data } = useAgents();
  return (agentId: string) => data?.find(({ id }) => id === agentId)?.name ?? agentId;
}

export function useUsage(days: number) {
  const id = useWorkspaceId();
  return useQuery({
    queryKey: ['usage', id, days],
    queryFn: () => api<{ data: UsageSummary }>('GET', `/workspaces/${id}/usage?days=${days}`),
    select: ({ data }) => data,
    staleTime: 0,
    refetchInterval: 30_000,
  });
}

export function usePerformance(days: number, filter: { agentId: string; provider: string }) {
  const id = useWorkspaceId();
  return useQuery({
    queryKey: ['performance', id, days, filter],
    queryFn: () => {
      const query = new URLSearchParams({ days: String(days) });
      for (const [name, value] of Object.entries(filter)) if (value) query.set(name, value);
      return api<{ data: PerformanceSummary }>('GET', `/workspaces/${id}/performance?${query}`);
    },
    // Keeps the page, and the filter somebody is using, while the next numbers load.
    placeholderData: (previous) => previous,
    select: ({ data }) => data,
    staleTime: 0,
    refetchInterval: 30_000,
  });
}

/** The results come with the release, so they never change while the page is open. */
export function useEvaluations() {
  return useQuery({
    queryKey: ['evaluations'],
    queryFn: () => api<{ data: AgentEvaluations[] }>('GET', '/evaluations'),
    select: ({ data }) => data,
    staleTime: Infinity,
  });
}

/** Read again on every visit, because an admin may have turned the agent off since. */
export function useAgentSettings(agentId: string) {
  const id = useWorkspaceId();
  return useQuery({
    queryKey: ['agent-settings', id],
    queryFn: () => api<{ data: AgentSettings[] }>('GET', `/workspaces/${id}/agent-settings`),
    select: ({ data }) => data.find((settings) => settings.agentId === agentId),
    staleTime: 0,
  });
}

export function useAlerts() {
  const id = useWorkspaceId();
  return useQuery({
    queryKey: ['alerts', id],
    queryFn: () => api<{ data: AlertOverview }>('GET', `/workspaces/${id}/alerts`),
    select: ({ data }) => data,
    refetchInterval: 60_000,
  });
}

export function useIntegrations() {
  const id = useWorkspaceId();
  return useQuery({
    queryKey: ['integrations', id],
    queryFn: () => api<{ data: Integration[] }>('GET', `/workspaces/${id}/integrations`),
    select: ({ data }) => data,
    refetchInterval: 60_000,
  });
}
