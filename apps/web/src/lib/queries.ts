import { roleHasPermission, type Permission } from '@platform/contracts';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { api, type Agent, type Approval, type Page, type Workspace } from './api.ts';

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
