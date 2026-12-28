'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ApiError } from '@/lib/api';
import { AuthProvider } from '@/lib/auth';

let browserQueryClient: QueryClient | undefined;

function getQueryClient(): QueryClient {
  const create = () =>
    new QueryClient({
      defaultOptions: {
        queries: {
          staleTime: 30_000,
          // 4xx are answers, not transient failures: retrying a 403/404 only delays the error.
          retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
        },
      },
    });
  // Keep server renders isolated and reuse one client in the browser.
  if (typeof window === 'undefined') return create();
  browserQueryClient ??= create();
  return browserQueryClient;
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={getQueryClient()}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  );
}
