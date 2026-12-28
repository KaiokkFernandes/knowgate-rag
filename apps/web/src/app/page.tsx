'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { RequireAuth } from '@/components/require-auth';
import { FullPageSpinner } from '@/components/ui';
import { lastOrg } from '@/lib/navigation';
import { useMe } from '@/lib/queries';

/** Sends the user to their last organization, the first one, or the organization picker. */
function Home() {
  const router = useRouter();
  const { data: me, isError } = useMe();

  useEffect(() => {
    if (isError) router.replace('/orgs');
    if (!me) return;
    const remembered = lastOrg();
    const org = me.organizations.find((o) => o.id === remembered) ?? me.organizations[0];
    router.replace(org ? `/orgs/${org.id}/chat` : '/orgs');
  }, [me, isError, router]);

  return <FullPageSpinner />;
}

export default function HomePage() {
  return (
    <RequireAuth>
      <Home />
    </RequireAuth>
  );
}
