import { notFound } from 'next/navigation';

import { z } from 'zod';

import { getConfiguredApTable } from '@kit/quality/ap-table-loader';
import { getSupabaseServerClient } from '@kit/supabase/server-client';
import { PageBody, PageHeader } from '@kit/ui/page';

import { Breadcrumb } from '~/components/quality/breadcrumb';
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
    .select('id, process, product, rows, invalid_rows, created_at, updated_at')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(`Could not load the PFMEA: ${error.message}`);
  if (!report) notFound();

  const apTable = getConfiguredApTable();

  return (
    <>
      <PageHeader
        title={`${report.process} PFMEA`}
        eyebrow={
          <Breadcrumb
            parents={[{ label: 'PFMEA', href: pathsConfig.app.pfmea }]}
            current={report.process}
          />
        }
        description={describeDates(
          report.product,
          report.created_at,
          report.updated_at,
        )}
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

/** "HSG-100 pump housing, created 27 May 2026, last revised 19 Dec 2026"; one date when never revised. */
function describeDates(
  product: string,
  createdAt: string | null,
  updatedAt: string,
): string {
  const revised = updatedAt.slice(0, 10);
  // created_at is nullable on old rows: then only the revision date is known.
  if (!createdAt) return `${product}, last revised ${formatDate(revised)}`;
  const created = createdAt.slice(0, 10);
  return revised > created
    ? `${product}, created ${formatDate(created)}, last revised ${formatDate(revised)}`
    : `${product}, created ${formatDate(created)}`;
}
