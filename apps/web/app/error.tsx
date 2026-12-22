'use client';

import { RotateCcw } from 'lucide-react';

import { Button } from '@kit/ui/button';
import { Trans } from '@kit/ui/trans';

import { StatusPage } from '~/components/status-page';

function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <StatusPage
      code={error.digest ? `Error ${error.digest}` : 'Error'}
      title={<Trans i18nKey={'common:genericError'} />}
      description={<Trans i18nKey={'common:genericErrorSubHeading'} />}
      actions={
        <Button onClick={reset}>
          <RotateCcw className={'mr-2 h-4'} aria-hidden />
          <Trans i18nKey={'common:retry'} />
        </Button>
      }
    />
  );
}

export default ErrorPage;
