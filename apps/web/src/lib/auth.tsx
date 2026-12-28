'use client';

import type { LoginRequest, RegisterRequest, AuthResponse } from '@knowgate/shared';
import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { API_URL, api, refreshAccessToken, setAccessToken, setSessionExpiredHandler } from './api';

type Status = 'loading' | 'authenticated' | 'anonymous';

interface AuthContextValue {
  status: Status;
  login: (input: LoginRequest) => Promise<void>;
  register: (input: RegisterRequest) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>('loading');

  useEffect(() => {
    setSessionExpiredHandler(() => {
      queryClient.clear();
      setStatus('anonymous');
    });
    // On load the access token is gone (memory only): the refresh cookie restores the session.
    void refreshAccessToken().then((token) => setStatus(token ? 'authenticated' : 'anonymous'));
    return () => setSessionExpiredHandler(null);
  }, [queryClient]);

  const start = useCallback(
    (tokens: AuthResponse) => {
      queryClient.clear();
      setAccessToken(tokens.accessToken);
      setStatus('authenticated');
    },
    [queryClient],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      login: async (input) => start(await api.post<AuthResponse>('/auth/login', input)),
      register: async (input) => start(await api.post<AuthResponse>('/auth/register', input)),
      logout: async () => {
        // Revokes the session server-side and clears the cookie; the local state goes anyway.
        await fetch(`${API_URL}/auth/logout`, { method: 'POST', credentials: 'include' }).catch(
          () => undefined,
        );
        setAccessToken(null);
        queryClient.clear();
        setStatus('anonymous');
      },
    }),
    [status, start, queryClient],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
