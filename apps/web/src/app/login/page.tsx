import { Suspense } from 'react';
import { AuthForm } from '@/components/auth-form';
import { FullPageSpinner } from '@/components/ui';

// useSearchParams (the ?next= destination) needs a Suspense boundary when prerendering.
export default function LoginPage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <AuthForm mode="login" />
    </Suspense>
  );
}
