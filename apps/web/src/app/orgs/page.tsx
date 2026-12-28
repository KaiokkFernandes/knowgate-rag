'use client';

import { createOrganizationRequestSchema } from '@knowgate/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { RequireAuth } from '@/components/require-auth';
import { Badge, Button, Card, CardHeader, ErrorText, Input, Logo, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { keys, useMe } from '@/lib/queries';

function Organizations() {
  const { data: me, isLoading } = useMe();
  const { logout } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');

  const create = useMutation({
    mutationFn: (orgName: string) => api.post<{ id: string }>('/orgs', { name: orgName }),
    onSuccess: async (org) => {
      await queryClient.invalidateQueries({ queryKey: keys.me });
      router.push(`/orgs/${org.id}/documents`);
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = createOrganizationRequestSchema.safeParse({ name });
    if (parsed.success) create.mutate(parsed.data.name);
  }

  return (
    <main className="mx-auto max-w-xl px-4 py-12">
      <div className="mb-8 flex items-center justify-between">
        <Logo />
        <Button variant="ghost" size="sm" onClick={() => void logout()}>
          Sair
        </Button>
      </div>

      <Card className="mb-6">
        <CardHeader
          title="Suas organizações"
          description={me ? `Conectado como ${me.email}` : undefined}
        />
        {isLoading ? (
          <div className="p-5 text-indigo-600">
            <Spinner />
          </div>
        ) : me && me.organizations.length > 0 ? (
          <ul className="divide-y divide-slate-100">
            {me.organizations.map((org) => (
              <li key={org.id}>
                <Link
                  href={`/orgs/${org.id}/chat`}
                  className="flex items-center justify-between px-5 py-3 text-sm hover:bg-slate-50"
                >
                  <span className="font-medium">{org.name}</span>
                  <Badge tone={org.role === 'ADMIN' ? 'indigo' : 'slate'}>
                    {org.role === 'ADMIN' ? 'Admin' : 'Membro'}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 py-4 text-sm text-slate-500">
            Você ainda não participa de nenhuma organização. Crie uma abaixo ou peça a um admin para
            adicionar o seu e-mail.
          </p>
        )}
      </Card>

      <Card>
        <CardHeader title="Nova organização" description="Você será o admin dela." />
        <form onSubmit={onSubmit} className="flex gap-2 p-5">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nome da empresa"
            maxLength={100}
            aria-label="Nome da organização"
          />
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            Criar
          </Button>
        </form>
        {create.isError && (
          <div className="px-5 pb-5">
            <ErrorText>{errorMessage(create.error)}</ErrorText>
          </div>
        )}
      </Card>
    </main>
  );
}

export default function OrganizationsPage() {
  return (
    <RequireAuth>
      <Organizations />
    </RequireAuth>
  );
}
