'use client';

import { useParams } from 'next/navigation';
import { useOrganization } from '@/lib/queries';

/** The organization of the current /orgs/[orgId] route and the user's role in it. */
export function useCurrentOrg() {
  const { orgId } = useParams<{ orgId: string }>();
  const query = useOrganization(orgId);
  return { orgId, org: query.data, isAdmin: query.data?.role === 'ADMIN', query };
}
