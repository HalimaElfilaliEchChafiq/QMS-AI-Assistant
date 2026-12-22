import readXlsxFile from 'read-excel-file/node';
import { describe, expect, it } from 'vitest';

import { type PfmeaRow } from '../pfmea';
import {
  PFMEA_COLUMN_COUNT,
  PFMEA_HEADER_ROW,
  PFMEA_STEPS,
  pfmeaSheet,
  pfmeaWorkbook,
} from '../pfmea-export';

const row = (
  step: string,
  s: number,
  o: number,
  d: number,
  ap: PfmeaRow['actionPriority'],
): PfmeaRow => ({
  processStep: step,
  processFunction: 'Press bearing to depth 12.0 +/- 0.1 mm',
  failureMode: 'Bearing short of depth',
  failureEffect: 'Noise at customer',
  failureCause: 'Worn stop block',
  preventionControl: 'Weekly stop-block check',
  detectionControl: 'Force-displacement monitoring',
  severity: s,
  occurrence: o,
  detection: d,
  actionPriority: ap,
});

const meta = {
  company: 'Atlas Components',
  customer: 'Northline Pumps',
  subject: 'Water pump housing line',
  product: 'WP-220 housing',
  pfmeaId: 'PF-0042',
  startDate: '2027-01-15',
  apStatement:
    'Action Priority follows the AIAG-VDA 2019 logic, reconstructed from public sources.',
};
const rows = [
  row('OP20 Press-fit', 7, 4, 3, 'M'),
  row('OP30 Leak test', 9, 5, 6, 'H'),
  row('OP40 Pack', 3, 2, 2, 'L'),
];

describe('pfmeaSheet', () => {
  const sheet = pfmeaSheet(meta, rows);

  it('lays out the five analysis steps over all columns', () => {
    expect(PFMEA_STEPS.map((s) => s.title)).toEqual([
      'Structure analysis (step 2)',
      'Function analysis (step 3)',
      'Failure analysis (step 4)',
      'Risk analysis (step 5)',
      'Optimization (step 6)',
    ]);
    for (const r of [
      sheet[0]!,
      ...sheet.slice(1, 4),
      sheet[PFMEA_HEADER_ROW - 1]!,
      sheet[PFMEA_HEADER_ROW]!,
      ...sheet.slice(PFMEA_HEADER_ROW + 1),
    ]) {
      expect(r).toHaveLength(PFMEA_COLUMN_COUNT);
    }
  });

  it('colours each AP cell with its priority fill (M amber, H red, L green)', () => {
    const apIndex = PFMEA_STEPS.slice(0, 4)
      .flatMap((s) => s.columns)
      .findIndex((c) => c.header === 'AP');
    const fills = sheet
      .slice(PFMEA_HEADER_ROW + 1)
      .map((r) => (r[apIndex] as { backgroundColor?: string }).backgroundColor);
    expect(fills).toEqual(['#FCE8B2', '#F4C7C3', '#D9EAD3']);
  });
});

describe('pfmeaWorkbook', () => {
  it('writes an .xlsx that reads back with the planning header, column headers and rows', async () => {
    const buffer = await pfmeaWorkbook(meta, rows);
    expect(buffer.subarray(0, 2).toString()).toBe('PK');
    const [sheet] = await readXlsxFile(buffer);
    const data = sheet!.data as unknown[][];
    expect(data[0]![0]).toBe('Process FMEA (PFMEA)');
    expect(data.flat()).toEqual(
      expect.arrayContaining(['Atlas Components', 'PF-0042', meta.apStatement]),
    );
    const headerRow = data.findIndex((r) => r.includes('Failure mode (FM)'));
    const headers = data[headerRow]!;
    const body = data.slice(headerRow + 1);
    expect(body).toHaveLength(3);
    const col = (name: string, occurrence = 0) =>
      headers.reduce<number[]>(
        (acc, h, i) => (h === name ? [...acc, i] : acc),
        [],
      )[occurrence]!;
    expect(
      body.map((r) => [
        r[col('Process step')],
        r[col('S')],
        r[col('O')],
        r[col('D')],
        r[col('AP')],
      ]),
    ).toEqual([
      ['OP20 Press-fit', 7, 4, 3, 'M'],
      ['OP30 Leak test', 9, 5, 6, 'H'],
      ['OP40 Pack', 3, 2, 2, 'L'],
    ]);
    expect(body.every((r) => r[col('Process item')] === 'WP-220 housing')).toBe(
      true,
    );
    // Optimization columns stay empty for the team.
    expect(
      body.every(
        (r) => r[col('Prevention action')] === null && r[col('AP', 1)] === null,
      ),
    ).toBe(true);
  });

  it('exports the optimization actions entered in the grid and leaves results blank when none were entered', async () => {
    const planned: PfmeaRow = {
      ...row('OP30 Leak test', 9, 5, 6, 'H'),
      preventionAction: 'Temperature-compensated tester',
      detectionAction: 'Daily master part check',
      responsible: 'Priya Nair',
      targetDate: '2027-02-15',
      actionStatus: 'implementation_pending',
    };
    const [sheet] = await readXlsxFile(await pfmeaWorkbook(meta, [planned]));
    const data = sheet!.data as unknown[][];
    const headers =
      data[data.findIndex((r) => r.includes('Failure mode (FM)'))]!;
    const body = data.at(-1)!;
    const at = (name: string) => body[headers.indexOf(name)];
    expect([
      at('Prevention action'),
      at('Detection action'),
      at('Responsible person'),
      at('Target completion date'),
      at('Status'),
    ]).toEqual([
      'Temperature-compensated tester',
      'Daily master part check',
      'Priya Nair',
      '2027-02-15',
      'Implementation pending',
    ]);
    expect(at('Action taken with evidence')).toBeNull();
  });

  it('exports the results of a completed action with the revised ratings and their AP', async () => {
    const done: PfmeaRow = {
      ...row('OP30 Leak test', 9, 5, 6, 'H'),
      detectionAction: 'Daily master part check',
      actionStatus: 'completed',
      actionTaken: 'Master part checked at every shift start',
      completionDate: '2027-02-10',
      revisedSeverity: 9,
      revisedOccurrence: 5,
      revisedDetection: 3,
      revisedActionPriority: 'M',
    };
    const [sheet] = await readXlsxFile(await pfmeaWorkbook(meta, [done]));
    const data = sheet!.data as unknown[][];
    const headers =
      data[data.findIndex((r) => r.includes('Failure mode (FM)'))]!;
    const body = data.at(-1)!;
    const step6 = headers.indexOf('Action taken with evidence');
    // The revised S, O, D and AP follow the results columns, after the first S, O, D and AP.
    const after = (name: string) => body[headers.indexOf(name, step6)];
    expect([
      body[step6],
      after('Completion date'),
      after('S'),
      after('O'),
      after('D'),
      after('AP'),
    ]).toEqual([
      'Master part checked at every shift start',
      '2027-02-10',
      9,
      5,
      3,
      'M',
    ]);
  });

  it('writes a valid form with no rows', async () => {
    const [sheet] = await readXlsxFile(await pfmeaWorkbook(meta, []));
    expect(
      (sheet!.data as unknown[][]).some((r) => r.includes('Failure mode (FM)')),
    ).toBe(true);
  });
});
