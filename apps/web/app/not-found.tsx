import Link from 'next/link';

import { ArrowLeft } from 'lucide-react';

import { Button } from '@kit/ui/button';
import { Trans } from '@kit/ui/trans';

import { StatusPage } from '~/components/status-page';
import { createI18nServerInstance } from '~/lib/i18n/i18n.server';
import { withI18n } from '~/lib/i18n/with-i18n';

export const generateMetadata = async () => {
  const i18n = await createI18nServerInstance();

  return { title: i18n.t('common:notFound') };
};

function NotFoundPage() {
  return (
    <StatusPage
      code={'404'}
      title={<Trans i18nKey={'common:pageNotFound'} />}
      description={<Trans i18nKey={'common:pageNotFoundSubHeading'} />}
      actions={
        <Button asChild variant={'outline'}>
          <Link href={'/home'}>
            <ArrowLeft className={'mr-2 h-4'} aria-hidden />
            <Trans i18nKey={'common:backToHomePage'} />
          </Link>
        </Button>
      }
    />
  );
}

export default withI18n(NotFoundPage);
