import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ChevronRight } from 'lucide-react';
import { z } from 'zod';

import { EightDReportSchema } from '@kit/quality/eight-d';
import { getSupabaseServerClient } from '@kit/supabase/server-client';
import { PageBody, PageHeader } from '@kit/ui/page';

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
      .select('id, reference, title, report, created_by')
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
        title={
          <>
            <span className="text-muted-foreground mr-1 align-middle font-mono text-base font-medium">
              {row.reference}
            </span>{' '}
            {row.title}
          </>
        }
        description={
          // The header renders the description inside a paragraph, so the breadcrumb is inline content.
          <span className="inline-flex items-center gap-1">
            <Link
              href={pathsConfig.app.eightD}
              className="hover:text-foreground hover:underline focus-visible:underline"
            >
              8D reports
            </Link>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden />
            <span aria-current="page" className="font-mono">
              {row.reference}
            </span>
          </span>
        }
      />
      <PageBody>
        {parsed.success ? (
          <EightDEditor
            id={row.id}
            initialTitle={row.title}
            initialReport={parsed.data}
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
