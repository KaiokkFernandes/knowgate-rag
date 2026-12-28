const LAST_ORG_KEY = 'knowgate:lastOrg';

/**
 * Only same-site relative paths are accepted as a post-login destination: "//evil.com" and
 * "javascript:" would turn the ?next= parameter into an open redirect or an XSS.
 */
export function safeNext(next: string | null): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return null;
  return next;
}

export function rememberOrg(orgId: string): void {
  try {
    localStorage.setItem(LAST_ORG_KEY, orgId);
  } catch {
    // Storage disabled: the app just opens the first organization.
  }
}

export function lastOrg(): string | null {
  try {
    return localStorage.getItem(LAST_ORG_KEY);
  } catch {
    return null;
  }
}
