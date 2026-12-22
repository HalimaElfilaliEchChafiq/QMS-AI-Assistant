import { notFound } from 'next/navigation';

import { z } from 'zod';

import { EightDReportSchema } from '@kit/quality/eight-d';
import { getSupabaseServerClient } from '@kit/supabase/server-client';
import { PageBody, PageHeader } from '@kit/ui/page';

import { Breadcrumb } from '~/components/quality/breadcrumb';
import pathsConfig from '~/config/paths.config';

import { EightDEditor } from '../_components/eight-d-editor';

export const metadata = { title: '8D report' };

export default async function EightDReportPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();

  const client = getSupabaseServerClient();
  const [{ data: row, error }, { data: auth }] = await Promise.all([
    client
      .from('eight_d_reports')
      .select(
        'id, reference, title, customer, part, report, created_by, updated_at, criticality',
      )
      .eq('id', id)
      .maybeSingle(),
    client.auth.getUser(),
  ]);
  if (error) throw new Error(`Could not load the 8D report: ${error.message}`);
  if (!row) notFound();

  const { data: account } = auth.user
    ? await client
        .from('accounts')
        .select('role')
        .eq('id', auth.user.id)
        .maybeSingle()
    : { data: null };
  const canEdit = auth.user?.id === row.created_by || account?.role === 'admin';
  const parsed = EightDReportSchema.safeParse(row.report);

  return (
    <>
      <PageHeader
        eyebrow={
          <Breadcrumb
            parents={[{ label: '8D reports', href: pathsConfig.app.eightD }]}
            current={row.reference}
          />
        }
        title={row.title}
        description={
          parsed.success && parsed.data.d1Team.leader.trim()
            ? `Led by ${parsed.data.d1Team.leader.trim()}`
            : undefined
        }
      />
      <PageBody>
        {parsed.success ? (
          <EightDEditor
            id={row.id}
            initialTitle={row.title}
            initialReport={parsed.data}
            initialUpdatedAt={row.updated_at}
            canEdit={canEdit}
          />
        ) : (
          <div
            role="alert"
            className="border-danger/40 bg-danger-subtle text-danger rounded-md border px-4 py-3 text-sm"
          >
            The stored report does not match the 8D schema (
            {parsed.error.issues[0]?.path.join('.')}:{' '}
            {parsed.error.issues[0]?.message}). Ask an admin to repair it.
          </div>
        )}
      </PageBody>
    </>
  );
}
