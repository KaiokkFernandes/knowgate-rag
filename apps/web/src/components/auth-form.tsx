'use client';

import { loginRequestSchema, registerRequestSchema } from '@knowgate/shared';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { safeNext } from '@/lib/navigation';
import { Button, ErrorText, Field, Input, Logo } from './ui';

export function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const { status, login, register } = useAuth();
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next')) ?? '/';
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (status === 'authenticated') router.replace(next);
  }, [status, router, next]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    // Same Zod schemas as the API: the user sees the rules before a round trip.
    const parsed =
      mode === 'login' ? loginRequestSchema.safeParse(form) : registerRequestSchema.safeParse(form);
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      setError(
        field === 'password'
          ? 'A senha precisa ter entre 8 e 128 caracteres.'
          : field === 'email'
            ? 'Informe um e-mail válido.'
            : 'Preencha todos os campos.',
      );
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const data = parsed.data;
      if (mode === 'register' && 'name' in data && typeof data.name === 'string') {
        await register({ ...data, name: data.name });
      } else {
        await login(data);
      }
    } catch (e) {
      setError(errorMessage(e));
      setSubmitting(false);
    }
  }

  const isLogin = mode === 'login';
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <Logo />
          <p className="text-sm text-slate-500">
            Respostas com fonte, a partir dos documentos que você pode ver.
          </p>
        </div>
        <form
          onSubmit={(e) => void onSubmit(e)}
          noValidate
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
        >
          <h1 className="text-lg font-semibold">{isLogin ? 'Entrar' : 'Criar conta'}</h1>
          {!isLogin && (
            <Field label="Nome">
              <Input name="name" autoComplete="name" required />
            </Field>
          )}
          <Field label="E-mail">
            <Input name="email" type="email" autoComplete="email" required />
          </Field>
          <Field label="Senha" hint={isLogin ? undefined : 'Pelo menos 8 caracteres.'}>
            <Input
              name="password"
              type="password"
              autoComplete={isLogin ? 'current-password' : 'new-password'}
              required
            />
          </Field>
          <ErrorText>{error}</ErrorText>
          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? 'Aguarde…' : isLogin ? 'Entrar' : 'Criar conta'}
          </Button>
        </form>
        <p className="mt-4 text-center text-sm text-slate-500">
          {isLogin ? 'Ainda não tem conta? ' : 'Já tem conta? '}
          <Link
            href={`${isLogin ? '/register' : '/login'}${next !== '/' ? `?next=${encodeURIComponent(next)}` : ''}`}
            className="font-medium text-indigo-600 hover:underline"
          >
            {isLogin ? 'Criar conta' : 'Entrar'}
          </Link>
        </p>
      </div>
    </main>
  );
}
