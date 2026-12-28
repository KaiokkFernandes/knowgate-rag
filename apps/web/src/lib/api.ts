import type { AuthResponse } from '@knowgate/shared';

/** Public by definition: inlined into the browser bundle at build time. */
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

/** An HTTP error from the API, with the parsed body when there is one. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * The access token lives only in memory (a module variable, not localStorage), so an XSS
 * cannot read a long-lived credential from storage. A page reload loses it, and the
 * httpOnly refresh cookie gets a new one.
 */
let accessToken: string | null = null;
let refreshing: Promise<string | null> | null = null;
let onSessionExpired: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

/** Called when the refresh token is no longer valid (the user must log in again). */
export function setSessionExpiredHandler(handler: (() => void) | null): void {
  onSessionExpired = handler;
}

/**
 * Exchanges the refresh cookie for a new access token. Single-flight: concurrent callers
 * (several 401s at once, React Strict Mode running an effect twice) share one request,
 * because the API rotates the refresh token on every use and a second request with the old
 * one would be rejected.
 */
export function refreshAccessToken(): Promise<string | null> {
  refreshing ??= (async () => {
    try {
      const response = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!response.ok) return null;
      const body = (await response.json()) as AuthResponse;
      accessToken = body.accessToken;
      return accessToken;
    } catch {
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/**
 * fetch against the API with the access token. On a 401 it refreshes the token once and
 * retries; if the refresh fails too, the session is over.
 */
export async function apiFetch(path: string, init: RequestInit = {}, retry = true) {
  const headers = new Headers(init.headers);
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers,
    // The refresh cookie (Path=/auth) must travel to the API origin.
    credentials: 'include',
  });

  if (response.status === 401 && retry && !path.startsWith('/auth/')) {
    if (await refreshAccessToken()) return apiFetch(path, init, false);
    accessToken = null;
    onSessionExpired?.();
  }
  return response;
}

/** Turns a non-2xx response into an ApiError carrying the API's message. */
export async function toApiError(response: Response): Promise<ApiError> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // Empty or non-JSON body.
  }
  const raw = (body as { message?: unknown } | null)?.message;
  const message = Array.isArray(raw) ? raw.join(', ') : typeof raw === 'string' ? raw : '';
  return new ApiError(response.status, message || response.statusText, body);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await apiFetch(path, init);
  if (!response.ok) throw await toApiError(response);
  if (response.status === 204 || response.status === 202) return undefined as T;
  return (await response.json()) as T;
}

function json(method: string, body?: unknown): RequestInit {
  return body === undefined
    ? { method }
    : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) => request<T>(path, json('POST', body)),
  put: <T>(path: string, body?: unknown) => request<T>(path, json('PUT', body)),
  patch: <T>(path: string, body?: unknown) => request<T>(path, json('PATCH', body)),
  delete: <T = void>(path: string) => request<T>(path, { method: 'DELETE' }),
  /** multipart/form-data: the browser sets the Content-Type with the boundary. */
  upload: <T>(path: string, form: FormData) => request<T>(path, { method: 'POST', body: form }),
};

/** Known API messages (English, for developers) shown to the user in Portuguese. */
const MESSAGES: Record<string, string> = {
  'Invalid credentials': 'E-mail ou senha incorretos.',
  'E-mail already registered': 'Já existe uma conta com este e-mail.',
  'No user with this e-mail': 'Nenhuma conta com este e-mail. A pessoa precisa se cadastrar antes.',
  'User is already a member': 'Essa pessoa já é membro da organização.',
  'A team with this name already exists': 'Já existe um time com esse nome.',
  'User is not a member of this organization': 'Essa pessoa não é membro da organização.',
  'Only FAILED documents can be reprocessed': 'Só documentos com falha podem ser reprocessados.',
  'An organization must keep at least one admin':
    'A organização precisa manter pelo menos um admin.',
  'File content does not match its extension': 'O conteúdo do arquivo não corresponde à extensão.',
  'Only PDF, Markdown (.md) and text (.txt) files':
    'Envie apenas PDF, Markdown (.md) ou texto (.txt).',
  'The PDF could not be read (corrupted or encrypted)':
    'Não foi possível ler o PDF (corrompido ou protegido por senha).',
  'Unknown team': 'Time não encontrado.',
  'The file has no extractable text (scanned PDFs are not supported)':
    'O arquivo não tem texto extraível (PDFs escaneados não são suportados).',
};

const BY_STATUS: Record<number, string> = {
  400: 'Dados inválidos. Confira os campos.',
  401: 'Sua sessão expirou. Entre novamente.',
  403: 'Você não tem permissão para isso.',
  404: 'Não encontrado.',
  409: 'Conflito com o estado atual. Atualize a página.',
  413: 'Arquivo grande demais.',
  415: 'Tipo de arquivo não suportado. Envie PDF, Markdown ou TXT.',
  422: 'Não foi possível ler o arquivo.',
  429: 'Muitas requisições. Aguarde um pouco e tente de novo.',
};

/** A message for the user, in Portuguese, for any error thrown by the API helpers. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const known = MESSAGES[error.message];
    if (known) return known;
    // Messages the API already writes in Portuguese (e.g. the daily usage limit).
    if (/[ãçéêíóõú]/i.test(error.message)) return error.message;
    return BY_STATUS[error.status] ?? 'Algo deu errado no servidor. Tente novamente.';
  }
  return 'Não foi possível falar com o servidor. Verifique sua conexão.';
}
