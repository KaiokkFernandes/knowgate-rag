'use client';

import type { UsageReport } from '@knowgate/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import type {
  ChunkView,
  ConversationDetail,
  ConversationSummary,
  DocumentView,
  Me,
  Member,
  Organization,
  Team,
  TeamMember,
} from './types';

/** Query keys in one place, so mutations invalidate exactly what they change. */
export const keys = {
  me: ['me'] as const,
  org: (orgId: string) => ['org', orgId] as const,
  documents: (orgId: string) => ['org', orgId, 'documents'] as const,
  chunk: (orgId: string, chunkId: string) => ['org', orgId, 'chunk', chunkId] as const,
  members: (orgId: string) => ['org', orgId, 'members'] as const,
  teams: (orgId: string) => ['org', orgId, 'teams'] as const,
  teamMembers: (orgId: string, teamId: string) => ['org', orgId, 'teams', teamId] as const,
  conversations: (orgId: string) => ['org', orgId, 'conversations'] as const,
  conversation: (orgId: string, id: string) => ['org', orgId, 'conversations', id] as const,
  usage: (orgId: string, days: number) => ['org', orgId, 'usage', days] as const,
};

export const useMe = () => useQuery({ queryKey: keys.me, queryFn: () => api.get<Me>('/me') });

export const useOrganization = (orgId: string) =>
  useQuery({ queryKey: keys.org(orgId), queryFn: () => api.get<Organization>(`/orgs/${orgId}`) });

export const useDocuments = (orgId: string) =>
  useQuery({
    queryKey: keys.documents(orgId),
    queryFn: () => api.get<DocumentView[]>(`/orgs/${orgId}/documents`),
    // Embeddings run in the background: poll while any document is still being processed.
    refetchInterval: (query) =>
      query.state.data?.some((d) => d.status === 'PENDING' || d.status === 'PROCESSING')
        ? 2000
        : false,
  });

export const useChunk = (orgId: string, documentId: string, chunkId: string, enabled = true) =>
  useQuery({
    enabled,
    queryKey: keys.chunk(orgId, chunkId),
    queryFn: () => api.get<ChunkView>(`/orgs/${orgId}/documents/${documentId}/chunks/${chunkId}`),
    // A stored chunk never changes (re-uploading creates new chunks).
    staleTime: Infinity,
  });

export const useMembers = (orgId: string) =>
  useQuery({
    queryKey: keys.members(orgId),
    queryFn: () => api.get<Member[]>(`/orgs/${orgId}/members`),
  });

export const useTeams = (orgId: string) =>
  useQuery({ queryKey: keys.teams(orgId), queryFn: () => api.get<Team[]>(`/orgs/${orgId}/teams`) });

export const useTeamMembers = (orgId: string, teamId: string) =>
  useQuery({
    queryKey: keys.teamMembers(orgId, teamId),
    queryFn: () => api.get<TeamMember[]>(`/orgs/${orgId}/teams/${teamId}/members`),
  });

export const useConversations = (orgId: string) =>
  useQuery({
    queryKey: keys.conversations(orgId),
    queryFn: () => api.get<ConversationSummary[]>(`/orgs/${orgId}/conversations`),
  });

export const useConversation = (orgId: string, id: string | null) =>
  useQuery({
    queryKey: keys.conversation(orgId, id ?? ''),
    queryFn: () => api.get<ConversationDetail>(`/orgs/${orgId}/conversations/${id}`),
    enabled: id !== null,
    // Loaded once when opened; turns asked afterwards live in the chat page state, so a
    // background refetch would show them twice.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

export const useUsage = (orgId: string, days: number) =>
  useQuery({
    queryKey: keys.usage(orgId, days),
    queryFn: () => api.get<UsageReport>(`/orgs/${orgId}/usage?days=${days}`),
  });
