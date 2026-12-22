/**
 * PFMEA export to Excel in the AIAG-VDA form layout: a planning header
 * (step 1), then one band per step: structure analysis (2), function
 * analysis (3), failure analysis (4), risk analysis (5) and optimization (6).
 * Optimization actions and their results (action taken, completion date,
 * revised S, O, D and the recomputed AP) are exported as entered in the grid;
 * only the remarks column is left for the team.
 *
 * The sheet is built as plain data (`pfmeaSheet`), which the tests read
 * back, and written with write-excel-file (MIT).
 */
import writeXlsxFile, {
  type CellObject,
  type Row,
} from 'write-excel-file/node';

import { type ActionPriority } from './action-priority';
import { PFMEA_ACTION_STATUS_LABEL, type PfmeaRow } from './pfmea';

export interface PfmeaExportMeta {
  company: string;
  customer?: string;
  subject: string;
  product: string;
  pfmeaId: string;
  startDate: string;
  revisionDate?: string;
  team?: string;
  responsibility?: string;
  /** Statement of the Action Priority table used (for example its provenance). */
  apStatement: string;
}

interface Column {
  header: string;
  width: number;
  value: (row: PfmeaRow, meta: PfmeaExportMeta) => string | number;
}

const blank = () => '';

/** Columns of the form, grouped by AIAG-VDA step. */
export const PFMEA_STEPS: Array<{ title: string; columns: Column[] }> = [
  {
    title: 'Structure analysis (step 2)',
    columns: [
      {
        header: 'Process item',
        width: 18,
        value: (_row, meta) => meta.product,
      },
      { header: 'Process step', width: 22, value: (row) => row.processStep },
      { header: 'Process work element', width: 16, value: blank },
    ],
  },
  {
    title: 'Function analysis (step 3)',
    columns: [
      {
        header: 'Function of the process step and product characteristic',
        width: 30,
        value: (row) => row.processFunction,
      },
      {
        header: 'Function of the work element and process characteristic',
        width: 22,
        value: blank,
      },
    ],
  },
  {
    title: 'Failure analysis (step 4)',
    columns: [
      {
        header: 'Failure effect (FE)',
        width: 28,
        value: (row) => row.failureEffect,
      },
      { header: 'S', width: 5, value: (row) => row.severity },
      {
        header: 'Failure mode (FM)',
        width: 26,
        value: (row) => row.failureMode,
      },
      {
        header: 'Failure cause (FC)',
        width: 26,
        value: (row) => row.failureCause,
      },
    ],
  },
  {
    title: 'Risk analysis (step 5)',
    columns: [
      {
        header: 'Current prevention control (PC)',
        width: 26,
        value: (row) => row.preventionControl,
      },
      { header: 'O', width: 5, value: (row) => row.occurrence },
      {
        header: 'Current detection control (DC)',
        width: 26,
        value: (row) => row.detectionControl,
      },
      { header: 'D', width: 5, value: (row) => row.detection },
      { header: 'AP', width: 8, value: (row) => row.actionPriority },
    ],
  },
  {
    title: 'Optimization (step 6)',
    columns: [
      {
        header: 'Prevention action',
        width: 24,
        value: (row) => row.preventionAction ?? '',
      },
      {
        header: 'Detection action',
        width: 24,
        value: (row) => row.detectionAction ?? '',
      },
      {
        header: 'Responsible person',
        width: 18,
        value: (row) => row.responsible ?? '',
      },
      {
        header: 'Target completion date',
        width: 14,
        value: (row) => row.targetDate ?? '',
      },
      {
        header: 'Status',
        width: 16,
        value: (row) =>
          row.actionStatus ? PFMEA_ACTION_STATUS_LABEL[row.actionStatus] : '',
      },
      {
        header: 'Action taken with evidence',
        width: 24,
        value: (row) => row.actionTaken ?? '',
      },
      {
        header: 'Completion date',
        width: 14,
        value: (row) => row.completionDate ?? '',
      },
      { header: 'S', width: 5, value: (row) => row.revisedSeverity ?? '' },
      { header: 'O', width: 5, value: (row) => row.revisedOccurrence ?? '' },
      { header: 'D', width: 5, value: (row) => row.revisedDetection ?? '' },
      {
        header: 'AP',
        width: 8,
        value: (row) => row.revisedActionPriority ?? '',
      },
      { header: 'Remarks', width: 18, value: blank },
    ],
  },
];

const COLUMNS = PFMEA_STEPS.flatMap((s) => s.columns);
export const PFMEA_COLUMN_COUNT = COLUMNS.length;

/** Print colours of the exported file (Excel needs literal colours; these are not UI tokens). */
const AP_FILL: Record<ActionPriority, string> = {
  H: '#F4C7C3',
  M: '#FCE8B2',
  L: '#D9EAD3',
};
const HEADER_FILL = '#E8EAED';
const BORDER = '#9AA0A6';

const header = (value: string, extra: Partial<CellObject> = {}): CellObject =>
  ({
    value,
    fontWeight: 'bold',
    backgroundColor: HEADER_FILL,
    borderColor: BORDER,
    wrap: true,
    alignVertical: 'center',
    ...extra,
  }) as CellObject;

/** The form as rows of cells, ready for write-excel-file. */
export function pfmeaSheet(
  meta: PfmeaExportMeta,
  rows: readonly PfmeaRow[],
): Row[] {
  const span = (
    label: string,
    value: string | undefined,
    labelSpan: number,
    valueSpan: number,
  ): Array<CellObject | null> => [
    header(label, { columnSpan: labelSpan }),
    ...Array<null>(labelSpan - 1).fill(null),
    {
      value: value ?? '',
      columnSpan: valueSpan,
      borderColor: BORDER,
      wrap: true,
    } as CellObject,
    ...Array<null>(valueSpan - 1).fill(null),
  ];
  const planningRow = (cells: Array<[string, string | undefined]>): Row => {
    const row = cells.flatMap(([label, value]) => span(label, value, 2, 4));
    return [
      ...row,
      ...Array<null>(PFMEA_COLUMN_COUNT - row.length).fill(null),
    ] as Row;
  };

  const title: Row = [
    {
      value: 'Process FMEA (PFMEA)',
      fontWeight: 'bold',
      fontSize: 14,
      columnSpan: PFMEA_COLUMN_COUNT,
    } as CellObject,
    ...Array<null>(PFMEA_COLUMN_COUNT - 1).fill(null),
  ];
  const planning: Row[] = [
    planningRow([
      ['Company', meta.company],
      ['Customer', meta.customer],
      ['PFMEA ID', meta.pfmeaId],
    ]),
    planningRow([
      ['Subject', meta.subject],
      ['Start date', meta.startDate],
      ['Revision date', meta.revisionDate],
    ]),
    planningRow([
      ['Process responsibility', meta.responsibility],
      ['Cross-functional team', meta.team],
      ['Action Priority', meta.apStatement],
    ]),
  ];
  const steps: Row = PFMEA_STEPS.flatMap((step) => [
    header(step.title, { columnSpan: step.columns.length, align: 'center' }),
    ...Array<null>(step.columns.length - 1).fill(null),
  ]) as Row;
  const columns: Row = COLUMNS.map((c) =>
    header(c.header, { align: 'center', height: 48 }),
  );
  const body: Row[] = rows.map((row) =>
    COLUMNS.map((c) => {
      const value = c.value(row, meta);
      const cell = {
        value,
        borderColor: BORDER,
        wrap: true,
        alignVertical: 'top',
        ...(typeof value === 'number' ? { align: 'center' } : {}),
      } as CellObject;
      return c.header === 'AP' && value !== ''
        ? ({
            ...cell,
            fontWeight: 'bold',
            align: 'center',
            backgroundColor: AP_FILL[value as ActionPriority],
          } as CellObject)
        : cell;
    }),
  );
  return [title, ...planning, [], steps, columns, ...body];
}

/** Index of the column header row in `pfmeaSheet` (0-based), for readers and frozen panes. */
export const PFMEA_HEADER_ROW = 6;

export async function pfmeaWorkbook(
  meta: PfmeaExportMeta,
  rows: readonly PfmeaRow[],
): Promise<Buffer> {
  return writeXlsxFile(pfmeaSheet(meta, rows), {
    sheet: 'PFMEA',
    columns: COLUMNS.map((c) => ({ width: c.width })),
    stickyRowsCount: PFMEA_HEADER_ROW + 1,
    orientation: 'landscape',
  }).toBuffer();
}
