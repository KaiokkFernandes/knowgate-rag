'use client';

import { addMemberRequestSchema, createTeamRequestSchema, type Role } from '@knowgate/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { formatDate } from '@/components/format';
import { useCurrentOrg } from '@/components/org-context';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorText,
  Input,
  PageHeader,
  Select,
  Spinner,
} from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { keys, useMe, useMembers, useTeamMembers, useTeams } from '@/lib/queries';
import type { Member, Team } from '@/lib/types';

function MembersCard({ orgId, isAdmin, meId }: { orgId: string; isAdmin: boolean; meId?: string }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const members = useMembers(orgId);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('MEMBER');
  const invalidate = () => queryClient.invalidateQueries({ queryKey: keys.members(orgId) });

  const add = useMutation({
    mutationFn: (body: { email: string; role: Role }) =>
      api.post<Member>(`/orgs/${orgId}/members`, body),
    onSuccess: () => {
      setEmail('');
      setRole('MEMBER');
      void invalidate();
    },
  });
  const changeRole = useMutation({
    mutationFn: ({ userId, role: newRole }: { userId: string; role: Role }) =>
      api.patch<Member>(`/orgs/${orgId}/members/${userId}`, { role: newRole }),
    onSuccess: async (_member, { userId }) => {
      await invalidate();
      // Demoting yourself changes what this page may show.
      if (userId === meId) await queryClient.invalidateQueries({ queryKey: keys.org(orgId) });
    },
  });
  const remove = useMutation({
    mutationFn: (userId: string) => api.delete(`/orgs/${orgId}/members/${userId}`),
    onSuccess: async (_result, userId) => {
      if (userId === meId) {
        await queryClient.invalidateQueries({ queryKey: keys.me });
        router.replace('/orgs');
        return;
      }
      await invalidate();
      // Team memberships go away with the organization membership.
      await queryClient.invalidateQueries({ queryKey: keys.teams(orgId) });
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = addMemberRequestSchema.safeParse({ email, role });
    if (parsed.success) add.mutate(parsed.data);
  }

  const error = add.error ?? changeRole.error ?? remove.error;
  return (
    <Card className="mb-6">
      <CardHeader
        title="Membros"
        description={
          isAdmin ? 'Admins enviam documentos, gerenciam times e veem o custo.' : undefined
        }
      />
      {isAdmin && (
        <form onSubmit={onSubmit} className="flex flex-wrap gap-2 border-b border-slate-100 p-5">
          <Input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="email@empresa.com"
            aria-label="E-mail do novo membro"
            className="max-w-xs"
          />
          <Select value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label="Papel">
            <option value="MEMBER">Membro</option>
            <option value="ADMIN">Admin</option>
          </Select>
          <Button type="submit" disabled={!email.trim() || add.isPending}>
            Adicionar
          </Button>
          <p className="w-full text-xs text-slate-500">
            A pessoa precisa ter criado uma conta com esse e-mail.
          </p>
        </form>
      )}
      {error && (
        <div className="px-5 pt-4">
          <ErrorText>{errorMessage(error)}</ErrorText>
        </div>
      )}
      {members.isLoading ? (
        <div className="p-5 text-indigo-600">
          <Spinner />
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {members.data?.map((member) => (
            <li
              key={member.userId}
              className="flex items-center justify-between gap-4 px-5 py-3 text-sm"
            >
              <div className="min-w-0">
                <p className="truncate font-medium">
                  {member.name}{' '}
                  {member.userId === meId && <span className="text-slate-400">(você)</span>}
                </p>
                <p className="truncate text-xs text-slate-500">
                  {member.email} · desde {formatDate(member.joinedAt)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {isAdmin ? (
                  <Select
                    aria-label={`Papel de ${member.name}`}
                    value={member.role}
                    disabled={changeRole.isPending}
                    onChange={(e) =>
                      changeRole.mutate({ userId: member.userId, role: e.target.value as Role })
                    }
                  >
                    <option value="MEMBER">Membro</option>
                    <option value="ADMIN">Admin</option>
                  </Select>
                ) : (
                  <Badge tone={member.role === 'ADMIN' ? 'indigo' : 'slate'}>
                    {member.role === 'ADMIN' ? 'Admin' : 'Membro'}
                  </Badge>
                )}
                {(isAdmin || member.userId === meId) && (
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={remove.isPending}
                    onClick={() => {
                      const self = member.userId === meId;
                      if (
                        window.confirm(
                          self
                            ? 'Sair desta organização?'
                            : `Remover ${member.name} da organização?`,
                        )
                      ) {
                        remove.mutate(member.userId);
                      }
                    }}
                  >
                    {member.userId === meId ? 'Sair' : 'Remover'}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function TeamDetail({
  orgId,
  team,
  isAdmin,
  members,
}: {
  orgId: string;
  team: Team;
  isAdmin: boolean;
  members: Member[];
}) {
  const queryClient = useQueryClient();
  const teamMembers = useTeamMembers(orgId, team.id);
  const [userId, setUserId] = useState('');
  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: keys.teamMembers(orgId, team.id) });
    await queryClient.invalidateQueries({ queryKey: keys.teams(orgId), exact: true });
  };
  const add = useMutation({
    mutationFn: (id: string) => api.put(`/orgs/${orgId}/teams/${team.id}/members/${id}`),
    onSuccess: async () => {
      setUserId('');
      await invalidate();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/orgs/${orgId}/teams/${team.id}/members/${id}`),
    onSuccess: invalidate,
  });
  const inTeam = new Set(teamMembers.data?.map((m) => m.userId));
  const candidates = members.filter((m) => !inTeam.has(m.userId));
  const error = add.error ?? remove.error;

  return (
    <div className="space-y-3 bg-slate-50/60 px-5 py-4">
      {teamMembers.isLoading ? (
        <Spinner className="text-indigo-600" />
      ) : teamMembers.data?.length === 0 ? (
        <p className="text-sm text-slate-500">Nenhum membro neste time.</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {teamMembers.data?.map((m) => (
            <li
              key={m.userId}
              className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white py-1 pr-1 pl-2.5 text-sm"
            >
              {m.name}
              {isAdmin && (
                <button
                  type="button"
                  aria-label={`Tirar ${m.name} do time`}
                  className="rounded px-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  onClick={() => remove.mutate(m.userId)}
                >
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {isAdmin && candidates.length > 0 && (
        <div className="flex gap-2">
          <Select
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            aria-label="Adicionar ao time"
          >
            <option value="">Adicionar pessoa…</option>
            {candidates.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name} ({m.email})
              </option>
            ))}
          </Select>
          <Button
            variant="secondary"
            disabled={!userId || add.isPending}
            onClick={() => add.mutate(userId)}
          >
            Adicionar
          </Button>
        </div>
      )}
      {error && <ErrorText>{errorMessage(error)}</ErrorText>}
    </div>
  );
}

function TeamsCard({ orgId, isAdmin }: { orgId: string; isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const teams = useTeams(orgId);
  const members = useMembers(orgId);
  const [name, setName] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (teamName: string) => api.post<Team>(`/orgs/${orgId}/teams`, { name: teamName }),
    onSuccess: (team) => {
      setName('');
      setOpenId(team.id);
      void queryClient.invalidateQueries({ queryKey: keys.teams(orgId) });
    },
  });
  const remove = useMutation({
    mutationFn: (teamId: string) => api.delete(`/orgs/${orgId}/teams/${teamId}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.teams(orgId) });
      // Documents shared only with this team lose that share.
      void queryClient.invalidateQueries({ queryKey: keys.documents(orgId) });
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = createTeamRequestSchema.safeParse({ name });
    if (parsed.success) create.mutate(parsed.data.name);
  }

  return (
    <Card>
      <CardHeader
        title="Times"
        description="Documentos restritos a times só aparecem para os membros deles (e para os admins)."
      />
      {isAdmin && (
        <form onSubmit={onSubmit} className="flex gap-2 border-b border-slate-100 p-5">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nome do time (ex.: RH)"
            maxLength={100}
            aria-label="Nome do time"
            className="max-w-xs"
          />
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            Criar time
          </Button>
        </form>
      )}
      {(create.error ?? remove.error) && (
        <div className="px-5 pt-4">
          <ErrorText>{errorMessage(create.error ?? remove.error)}</ErrorText>
        </div>
      )}
      {teams.isLoading ? (
        <div className="p-5 text-indigo-600">
          <Spinner />
        </div>
      ) : teams.data?.length === 0 ? (
        <p className="p-5 text-sm text-slate-500">Nenhum time ainda.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {teams.data?.map((team) => (
            <li key={team.id}>
              <div className="flex items-center justify-between px-5 py-3 text-sm">
                <button
                  type="button"
                  className="flex items-center gap-2 font-medium hover:text-indigo-700"
                  aria-expanded={openId === team.id}
                  onClick={() => setOpenId(openId === team.id ? null : team.id)}
                >
                  <span className="text-slate-400">{openId === team.id ? '▾' : '▸'}</span>
                  {team.name}
                  <Badge>
                    {team.memberCount} {team.memberCount === 1 ? 'membro' : 'membros'}
                  </Badge>
                </button>
                {isAdmin && (
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={remove.isPending}
                    onClick={() => {
                      if (
                        window.confirm(
                          `Excluir o time "${team.name}"? Documentos compartilhados só com ele ficam visíveis apenas para admins.`,
                        )
                      ) {
                        remove.mutate(team.id);
                      }
                    }}
                  >
                    Excluir
                  </Button>
                )}
              </div>
              {openId === team.id && (
                <TeamDetail
                  orgId={orgId}
                  team={team}
                  isAdmin={isAdmin}
                  members={members.data ?? []}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function PeoplePage() {
  const { orgId, isAdmin } = useCurrentOrg();
  const { data: me } = useMe();
  return (
    <main className="mx-auto max-w-4xl px-8 py-8">
      <PageHeader title="Pessoas e times" />
      <MembersCard orgId={orgId} isAdmin={isAdmin} meId={me?.id} />
      <TeamsCard orgId={orgId} isAdmin={isAdmin} />
    </main>
  );
}
