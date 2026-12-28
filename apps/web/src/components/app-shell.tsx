'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { rememberOrg } from '@/lib/navigation';
import { useMe } from '@/lib/queries';
import { useCurrentOrg } from './org-context';
import { Button, cx, FullPageSpinner, Logo, Select } from './ui';

const NAV = [
  { href: 'chat', label: 'Chat', adminOnly: false },
  { href: 'documents', label: 'Documentos', adminOnly: false },
  { href: 'people', label: 'Pessoas e times', adminOnly: false },
  { href: 'usage', label: 'Uso e custo', adminOnly: true },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const { orgId, org, isAdmin, query } = useCurrentOrg();
  const { data: me } = useMe();
  const { logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (org) rememberOrg(org.id);
  }, [org]);

  if (query.isError) {
    const notFound = query.error instanceof ApiError && query.error.status === 404;
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 text-center">
        <p className="text-sm text-slate-600">
          {notFound
            ? 'Organização não encontrada ou você não faz parte dela.'
            : 'Não foi possível carregar a organização.'}
        </p>
        <Link href="/orgs" className="text-sm font-medium text-indigo-600 hover:underline">
          Ver minhas organizações
        </Link>
      </main>
    );
  }
  if (!org) return <FullPageSpinner />;

  return (
    <div className="flex h-screen">
      <aside className="flex w-60 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="border-b border-slate-100 p-4">
          <Logo />
        </div>
        <div className="p-3">
          <Select
            aria-label="Organização"
            className="w-full"
            value={orgId}
            onChange={(e) =>
              router.push(e.target.value === 'new' ? '/orgs' : `/orgs/${e.target.value}/chat`)
            }
          >
            {(me?.organizations ?? [{ id: org.id, name: org.name }]).map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
            <option value="new">+ Outra organização…</option>
          </Select>
        </div>
        <nav className="flex-1 space-y-0.5 px-3">
          {NAV.filter((item) => isAdmin || !item.adminOnly).map((item) => {
            const href = `/orgs/${orgId}/${item.href}`;
            const active = pathname.startsWith(href);
            return (
              <Link
                key={item.href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'block rounded-lg px-3 py-2 text-sm font-medium',
                  active ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-50',
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="border-t border-slate-100 p-3">
          <div className="mb-2 px-1">
            <p className="truncate text-sm font-medium">{me?.name}</p>
            <p className="truncate text-xs text-slate-500">
              {me?.email} · {isAdmin ? 'Admin' : 'Membro'}
            </p>
          </div>
          <Button variant="ghost" size="sm" className="w-full" onClick={() => void logout()}>
            Sair
          </Button>
        </div>
      </aside>
      <div className="min-w-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}

/** Shown on admin-only pages to members (the API answers 403 anyway). */
export function AdminOnly({ children }: { children: ReactNode }) {
  const { isAdmin } = useCurrentOrg();
  if (!isAdmin) {
    return (
      <p className="p-8 text-sm text-slate-500">Esta página é exclusiva para administradores.</p>
    );
  }
  return children;
}
