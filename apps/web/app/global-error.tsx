'use client';

import { RotateCcw } from 'lucide-react';

import { Button } from '@kit/ui/button';

import { StatusPage } from '~/components/status-page';

// Rendered when the root layout itself fails, so the i18n provider is not
// available: the copy is plain English here.
function GlobalErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang={'en'}>
      <body>
        <StatusPage
          code={error.digest ? `Error ${error.digest}` : 'Error'}
          title={'The application failed to load.'}
          description={
            'Reload the page. If it keeps failing, check that the local Supabase stack is running.'
          }
          actions={
            <Button onClick={reset}>
              <RotateCcw className={'mr-2 h-4'} aria-hidden />
              Reload
            </Button>
          }
        />
      </body>
    </html>
  );
}

export default GlobalErrorPage;
