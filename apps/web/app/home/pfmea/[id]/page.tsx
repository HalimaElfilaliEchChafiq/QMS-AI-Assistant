import Link from 'next/link';
import { notFound } from 'next/navigation';

import { z } from 'zod';

import { getConfiguredApTable } from '@kit/quality/ap-table-loader';
import { getSupabaseServerClient } from '@kit/supabase/server-client';
import { PageBody, PageHeader } from '@kit/ui/page';

import { formatDate } from '~/components/quality/format';
import pathsConfig from '~/config/paths.config';

import { PfmeaGrid } from '../_components/pfmea-grid';

export const metadata = { title: 'PFMEA' };

export default async function PfmeaReportPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();

  // Row-level security limits the read to the owner and administrators, who are also the people allowed to edit.
  const { data: report, error } = await getSupabaseServerClient()
    .from('pfmea_reports')
    .select('id, process, product, rows, invalid_rows, created_at')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(`Could not load the PFMEA: ${error.message}`);
  if (!report) notFound();

  const apTable = getConfiguredApTable();

  return (
    <>
      <PageHeader
        title={`${report.process} PFMEA`}
        description={
          <>
            <Link
              href={pathsConfig.app.pfmea}
              className="hover:text-foreground hover:underline"
            >
              PFMEA
            </Link>
            <span aria-hidden> / </span>
            {report.product}, created{' '}
            {formatDate(String(report.created_at).slice(0, 10))}
          </>
        }
      />
      <PageBody>
        <PfmeaGrid
          reportId={report.id}
          initialRows={Array.isArray(report.rows) ? report.rows : []}
          invalidRows={
            Array.isArray(report.invalid_rows) ? report.invalid_rows : []
          }
          apTable={{
            id: apTable.id,
            statement: apTable.statement,
            cells: apTable.cells,
          }}
        />
      </PageBody>
    </>
  );
}
