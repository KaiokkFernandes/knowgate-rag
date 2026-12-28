import { Suspense } from 'react';
import { AuthForm } from '@/components/auth-form';
import { FullPageSpinner } from '@/components/ui';

export default function RegisterPage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <AuthForm mode="register" />
    </Suspense>
  );
}
