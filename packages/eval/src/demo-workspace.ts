/**
 * Demo records for the Quality cockpit of the fictional supplier Atlas
 * Components: corrective actions, 8D reports, one audit programme and document
 * review dates. Dates are offsets from the day the demo is seeded, so open and
 * overdue items look current whenever the demo is recorded. The audit
 * programme is produced by the real planner (@kit/quality/audit-program) and
 * every 8D report is validated with the application schema before insert.
 */
import { type SupabaseClient } from '@supabase/supabase-js';

import { DEFAULT_AP_TABLE } from '@kit/quality/action-priority';
import {
  type AuditProgramRequest,
  planAuditProgram,
} from '@kit/quality/audit-program';
import {
  type EightDReportInput,
  EightDReportSchema,
} from '@kit/quality/eight-d';
import {
  type PfmeaActionStatus,
  type PfmeaDraftRow,
  validatePfmeaRows,
  withRowIds,
} from '@kit/quality/pfmea';

type ActionPriority = 'H' | 'M' | 'L';
type ActionStatus = 'open' | 'in_progress' | 'done';

export interface DemoAction {
  title: string;
  process: string;
  source: 'pfmea' | '8d' | 'audit';
  sourceRef: string;
  ap?: ActionPriority;
  owner: string;
  /** Days from the seed date; negative is in the past. */
  dueInDays: number;
  status: ActionStatus;
  /** For done actions: days from the seed date. */
  completedInDays?: number;
  /** For actions on a PFMEA row: the step 6 column the action is entered in. */
  step6?: 'prevention' | 'detection';
  /** For done actions on a PFMEA row: what was done, and S, O, D after it. */
  result?: {
    taken: string;
    revised: { severity: number; occurrence: number; detection: number };
  };
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** ISO date `days` after `base` (UTC). */
export function isoDay(base: Date, days: number): string {
  return new Date(
    Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate()) +
      days * MS_PER_DAY,
  )
    .toISOString()
    .slice(0, 10);
}

/** YYYY-MM of the month that contains `base`. */
export function isoMonth(base: Date): string {
  return base.toISOString().slice(0, 7);
}

export const DEMO_ACTIONS: readonly DemoAction[] = [
  {
    title: 'Add a second bore-gauge check after tool change on OP 20',
    process: 'Machining',
    source: 'pfmea',
    sourceRef: 'PFMEA HSG-100 row 4',
    ap: 'H',
    owner: 'Tomas Reyes',
    dueInDays: -6,
    status: 'in_progress',
    step6: 'detection',
  },
  {
    title: 'Poka-yoke fixture for O-ring presence at leak-test station',
    process: 'Assembly',
    source: 'pfmea',
    sourceRef: 'PFMEA HSG-100 row 9',
    ap: 'L',
    owner: 'Priya Nair',
    dueInDays: 12,
    status: 'open',
    step6: 'detection',
  },
  {
    title: 'Torque-angle monitoring on the cover screws (station 30)',
    process: 'Assembly',
    source: 'pfmea',
    sourceRef: 'PFMEA ASM-210 row 3',
    ap: 'H',
    owner: 'Tomas Reyes',
    dueInDays: 21,
    status: 'open',
    step6: 'detection',
  },
  {
    title: 'Reduce coolant concentration drift: daily refractometer reading',
    process: 'Machining',
    source: 'pfmea',
    sourceRef: 'PFMEA HSG-100 row 6',
    ap: 'H',
    owner: 'Jonas Weber',
    dueInDays: -2,
    status: 'open',
    step6: 'prevention',
  },
  {
    title: 'Error-proof label printer template selection by part number',
    process: 'Packaging',
    source: 'pfmea',
    sourceRef: 'PFMEA PKG-050 row 1',
    ap: 'M',
    owner: 'Lena Brandt',
    dueInDays: 30,
    status: 'open',
    step6: 'prevention',
  },
  {
    title: 'Visual standard for burr acceptance on bracket edges',
    process: 'Machining',
    source: 'pfmea',
    sourceRef: 'PFMEA BR-100 row 3',
    ap: 'L',
    owner: 'Lena Brandt',
    dueInDays: 45,
    status: 'open',
    step6: 'detection',
  },
  {
    title: 'Re-tune the leak tester temperature compensation',
    process: 'Assembly',
    source: 'pfmea',
    sourceRef: 'PFMEA HSG-100 row 10',
    ap: 'H',
    owner: 'Priya Nair',
    dueInDays: -20,
    status: 'done',
    completedInDays: -24,
    step6: 'prevention',
    result: {
      taken:
        'Temperature compensation re-tuned and verified with parts at 20 and 40 °C; drift now within 0.3 cc/min',
      revised: { severity: 8, occurrence: 3, detection: 7 },
    },
  },
  {
    title:
      'Containment: 100 % leak re-test of housings in stock and in transit',
    process: 'Assembly',
    source: '8d',
    sourceRef: '8D-2026-017 D3',
    owner: 'Maya Okafor',
    dueInDays: -9,
    status: 'done',
    completedInDays: -10,
  },
  {
    // The 8D's lesson carried back into the PFMEA row that anticipated the failure.
    title:
      'Tool-life counter on the O-ring insertion tool (lesson from 8D-2026-017)',
    process: 'Assembly',
    source: 'pfmea',
    sourceRef: 'PFMEA HSG-100 row 8',
    ap: 'H',
    owner: 'Tomas Reyes',
    dueInDays: 5,
    status: 'in_progress',
    step6: 'prevention',
  },
  {
    title:
      'Change control for leak-test programs: release after a reject-master check (lesson from 8D-2026-017)',
    process: 'Assembly',
    source: 'pfmea',
    sourceRef: 'PFMEA HSG-100 row 11',
    ap: 'H',
    owner: 'Priya Nair',
    dueInDays: 9,
    status: 'in_progress',
    step6: 'prevention',
  },
  {
    // Done before 8D-2026-014 closed (closedInDays -6): the closure rests on it.
    title: 'Part tracking on station 30 (lesson from 8D-2026-014)',
    process: 'Assembly',
    source: 'pfmea',
    sourceRef: 'PFMEA ASM-210 row 2',
    ap: 'H',
    owner: 'Priya Nair',
    dueInDays: -7,
    status: 'done',
    completedInDays: -8,
    step6: 'detection',
    result: {
      taken:
        'Station 30 counts the tightening results per pump and blocks release until all four screws are recorded; tested with a part missing one screw',
      revised: { severity: 9, occurrence: 3, detection: 3 },
    },
  },
  {
    title: 'Replace the worn O-ring insertion tool on OP 40',
    process: 'Assembly',
    source: '8d',
    sourceRef: '8D-2026-017 D5',
    owner: 'Tomas Reyes',
    dueInDays: 5,
    status: 'in_progress',
  },
  {
    title: 'Release leak-test program changes only after a reject-master check',
    process: 'Assembly',
    source: '8d',
    sourceRef: '8D-2026-017 D5',
    owner: 'Priya Nair',
    dueInDays: 9,
    status: 'open',
  },
  {
    title: 'Sort bore diameters of lot 26-1182 with air gauge',
    process: 'Machining',
    source: '8d',
    sourceRef: '8D-2026-019 D3',
    owner: 'Jonas Weber',
    dueInDays: -1,
    status: 'in_progress',
  },
  {
    title: 'Calibration records for two bore gauges missing in the system',
    process: 'Machining',
    source: 'audit',
    sourceRef: 'IAR-2026-03 finding 2',
    owner: 'Jonas Weber',
    dueInDays: -14,
    status: 'open',
  },
  {
    title: 'Train new machining operators on the reaction plan',
    process: 'Machining',
    source: 'audit',
    sourceRef: 'IAR-2026-03 finding 1',
    owner: 'Jonas Weber',
    dueInDays: 18,
    status: 'open',
  },
  {
    title: 'Supplier scorecard: add PPM trend for resin suppliers',
    process: 'Purchasing',
    source: 'audit',
    sourceRef: 'IAR-2026-05 finding 1',
    owner: 'Maya Okafor',
    dueInDays: 40,
    status: 'open',
  },
];

interface DemoEightD {
  reference: string;
  title: string;
  /** Days from the seed date when the complaint arrived. */
  receivedInDays: number;
  closedInDays?: number;
  report: (base: Date) => EightDReportInput;
}

const team = [
  { name: 'Maya Okafor', role: 'Quality manager' },
  { name: 'Tomas Reyes', role: 'Quality engineer' },
  { name: 'Priya Nair', role: 'Process engineer' },
];

export const DEMO_EIGHT_DS: readonly DemoEightD[] = [
  {
    reference: '8D-2026-017',
    title: 'Housing leak at customer end-of-line test',
    receivedInDays: -16,
    report: (b) => ({
      complaint: {
        reference: 'NWM-QN-44812',
        customer: 'Northwind Motors',
        part: 'HSG-100 pump housing',
        receivedOn: isoDay(b, -16),
      },
      d1Team: { leader: 'Maya Okafor', members: team },
      d2Problem: {
        what: 'Pump housings fail the customer leak test at 2.5 bar',
        where: 'Northwind Motors assembly plant, end-of-line test',
        when: 'Three shipments in the last two weeks',
        howMany: '14 parts out of 3,200 delivered (4,375 ppm)',
        howDetected: 'Customer end-of-line leak test',
      },
      d3Containment: [
        {
          action: '100 % leak re-test of housings in stock and in transit',
          owner: 'Maya Okafor',
          due: isoDay(b, -9),
          verified: true,
        },
        {
          action: 'Certified shipments with a green label until closure',
          owner: 'Lena Brandt',
          due: isoDay(b, -12),
          verified: true,
        },
      ],
      d4RootCause: {
        occurrence: {
          problem: 'O-ring is pinched during insertion',
          steps: [
            {
              why: 'Why is the O-ring pinched?',
              because: 'The insertion tool rolls the ring over the groove edge',
            },
            {
              why: 'Why does the tool roll the ring?',
              because: 'The tool nose is worn beyond its profile tolerance',
            },
            {
              why: 'Why was the worn tool still in use?',
              because: 'Tool life is not counted for insertion tools',
            },
          ],
        },
        escape: {
          problem: 'The leak test did not reject the pinched O-ring',
          steps: [
            {
              why: 'Why did the leak test pass the part?',
              because:
                'The test pressure decay limit was set for a larger cavity',
            },
            {
              why: 'Why was the limit wrong?',
              because:
                'The program was copied from the previous housing variant',
            },
            {
              why: 'Why was the copied limit not detected?',
              because:
                'The changed program was released without a reject-master check; the next weekly check came three days later, after parts had shipped',
            },
            {
              why: 'Why was it released without that check?',
              because: 'Leak-test program changes have no change-control step',
            },
          ],
        },
        ishikawa: {
          effect: 'Housing leaks at the customer',
          causes: {
            man: ['Night-shift operator (ruled out: same rate on all shifts)'],
            machine: ['Worn O-ring insertion tool'],
            // The two root causes the 5-Why chains end on, verified in D4.
            method: [
              'No tool-life counter for insertion tools (root cause, occurrence)',
              'No change control for leak-test programs (root cause, escape)',
            ],
            material: ['O-ring hardness (ruled out: within certificate)'],
            measurement: ['Leak-test limit copied from another variant'],
            environment: [
              'Leak-tester temperature drift (ruled out: within 0.3 cc/min)',
            ],
          },
        },
        verifiedBy:
          'Worn tool, 20 parts: 6 pinched rings, all passed the old limit. New tool, 20 parts: none pinched. The corrected limit rejected all 6.',
      },
      d5Actions: [
        {
          action: 'Replace the worn O-ring insertion tool on OP 40',
          owner: 'Tomas Reyes',
          due: isoDay(b, 5),
          addresses: 'occurrence',
        },
        {
          action:
            'Release leak-test program changes only after a reject-master check',
          owner: 'Priya Nair',
          due: isoDay(b, 9),
          addresses: 'escape',
        },
      ],
      d6Implementation: [],
      d7Prevention: {
        pfmeaReviewed: false,
        controlPlanReviewed: false,
        lessonsLearned: '',
        similarProducts: '',
      },
      d8Closure: { closedOn: null, teamRecognised: false },
    }),
  },
  {
    reference: '8D-2026-019',
    title: 'Bore diameter above tolerance on lot 26-1182',
    receivedInDays: -4,
    report: (b) => ({
      complaint: {
        reference: 'NWM-QN-45067',
        customer: 'Northwind Motors',
        part: 'HSG-100 pump housing',
        receivedOn: isoDay(b, -4),
      },
      d1Team: {
        leader: 'Tomas Reyes',
        members: [
          team[1]!,
          { name: 'Jonas Weber', role: 'Machining supervisor' },
        ],
      },
      d2Problem: {
        what: 'Bore diameter 32.031 mm measured, tolerance 32.000 to 32.025 mm',
        where: 'Incoming inspection at the customer',
        when: 'Lot 26-1182, machined on night shift',
        howMany: '9 parts out of 60 sampled',
        howDetected: 'Customer incoming inspection',
      },
      d3Containment: [
        {
          action: 'Sort bore diameters of lot 26-1182 with air gauge',
          owner: 'Jonas Weber',
          due: isoDay(b, -1),
          verified: false,
        },
      ],
      d4RootCause: null,
      d5Actions: [],
      d6Implementation: [],
      d7Prevention: {
        pfmeaReviewed: false,
        controlPlanReviewed: false,
        lessonsLearned: '',
        similarProducts: '',
      },
      d8Closure: { closedOn: null, teamRecognised: false },
    }),
  },
  {
    reference: '8D-2026-011',
    title: 'Wrong part label on two pallets',
    receivedInDays: -62,
    closedInDays: -15,
    report: (b) => ({
      complaint: {
        reference: 'CT-2026-0918',
        customer: 'Calder Trucks',
        part: 'BR-100 mounting bracket',
        receivedOn: isoDay(b, -62),
      },
      d1Team: {
        leader: 'Lena Brandt',
        members: [{ name: 'Lena Brandt', role: 'Logistics lead' }, team[1]!],
      },
      d2Problem: {
        what: 'Pallet labels showed BR-110 for BR-100 brackets',
        where: 'Customer receiving dock',
        when: 'One delivery',
        howMany: '2 pallets, 480 parts',
        howDetected: 'Customer receiving scan',
      },
      d3Containment: [
        {
          action: 'Relabel the two pallets at the customer site',
          owner: 'Lena Brandt',
          due: isoDay(b, -60),
          verified: true,
        },
      ],
      d4RootCause: {
        occurrence: {
          problem: 'The wrong label template was printed',
          steps: [
            {
              why: 'Why was the wrong template printed?',
              because: 'The operator picked it from a free-text list',
            },
            {
              why: 'Why a free-text list?',
              because: 'The printer is not linked to the work order',
            },
            {
              why: 'Why is it not linked?',
              because: 'The link was never configured for the new printer',
            },
          ],
        },
        escape: {
          problem: 'The label check did not catch the mismatch',
          steps: [
            {
              why: 'Why was the mismatch not caught?',
              because:
                'The check compares the label with itself, not with the work order',
            },
            {
              why: 'Why is the check designed that way?',
              because: 'The scanner has no access to the work order',
            },
            {
              why: 'Why no access?',
              because: 'Scanner and order system were never integrated',
            },
          ],
        },
        ishikawa: {
          effect: 'Wrong part label at the customer',
          causes: {
            man: [],
            machine: ['Printer not linked to the work order'],
            method: ['Label check against itself'],
            material: [],
            measurement: ['Scanner without order data'],
            environment: [],
          },
        },
        verifiedBy:
          'Reproduced by selecting the wrong template on the free-text list',
      },
      d5Actions: [
        {
          action: 'Select the label template from the work order automatically',
          owner: 'Lena Brandt',
          due: isoDay(b, -40),
          addresses: 'occurrence',
        },
        {
          action: 'Scan label against the work order before pallet release',
          owner: 'Lena Brandt',
          due: isoDay(b, -35),
          addresses: 'escape',
        },
      ],
      d6Implementation: [
        {
          actionIndex: 0,
          implementedOn: isoDay(b, -38),
          effectiveness: 'No wrong labels in 6 weeks, 212 pallets shipped',
        },
        {
          actionIndex: 1,
          implementedOn: isoDay(b, -34),
          effectiveness:
            'Two deliberate wrong labels rejected in the verification test',
        },
      ],
      d7Prevention: {
        pfmeaReviewed: true,
        controlPlanReviewed: true,
        lessonsLearned:
          'Printers must be linked to the order system before release',
        similarProducts: 'All brackets shipped from the Riverton plant',
      },
      d8Closure: { closedOn: isoDay(b, -15), teamRecognised: true },
    }),
  },
  {
    reference: '8D-2026-021',
    title: 'Burr on bracket mounting hole',
    receivedInDays: -1,
    report: (b) => ({
      complaint: {
        reference: 'CT-2026-0977',
        customer: 'Calder Trucks',
        part: 'BR-100 mounting bracket',
        receivedOn: isoDay(b, -1),
      },
      d1Team: {
        leader: 'Priya Nair',
        members: [team[2]!, { name: 'Lena Brandt', role: 'Logistics lead' }],
      },
      d2Problem: {
        what: '',
        where: '',
        when: '',
        howMany: '',
        howDetected: '',
      },
      d3Containment: [],
      d4RootCause: null,
      d5Actions: [],
      d6Implementation: [],
      d7Prevention: {
        pfmeaReviewed: false,
        controlPlanReviewed: false,
        lessonsLearned: '',
        similarProducts: '',
      },
      d8Closure: { closedOn: null, teamRecognised: false },
    }),
  },
  {
    reference: '8D-2026-014',
    title: 'Missing cover screw on pump cover',
    receivedInDays: -48,
    closedInDays: -6,
    report: (b) => ({
      complaint: {
        reference: 'NWM-QN-43390',
        customer: 'Northwind Motors',
        part: 'ASM-210 pump cover',
        receivedOn: isoDay(b, -48),
      },
      d1Team: { leader: 'Tomas Reyes', members: [team[1]!, team[2]!] },
      d2Problem: {
        what: 'One of four cover screws missing',
        where: 'Customer line, station 12',
        when: 'One delivery, week 44',
        howMany: '1 assembly out of 1,150',
        howDetected: 'Operator at the customer line',
      },
      d3Containment: [
        {
          action: 'Visual check of all four screws on assemblies in stock',
          owner: 'Tomas Reyes',
          due: isoDay(b, -46),
          verified: true,
        },
      ],
      d4RootCause: {
        occurrence: {
          problem: 'The screwdriver cycle ended after three screws',
          steps: [
            {
              why: 'Why did the cycle end after three screws?',
              because: 'The operator restarted the program after a fault',
            },
            {
              why: 'Why did a restart skip a screw?',
              because:
                'The program counts screws from the restart, not per part',
            },
            {
              why: 'Why is it counted that way?',
              because: 'Part tracking was not enabled on station 30',
            },
          ],
        },
        escape: {
          problem: 'The station released the part with three screws',
          steps: [
            {
              why: 'Why was the part released?',
              because: 'Release only checks the last tightening result',
            },
            {
              why: 'Why only the last result?',
              because:
                'The screw count check was not part of the release logic',
            },
            {
              why: 'Why was it left out?',
              because:
                'The release logic was copied from a three-screw variant',
            },
          ],
        },
        ishikawa: {
          effect: 'Missing cover screw at the customer',
          causes: {
            man: ['Restart after a fault without supervisor'],
            machine: ['Screw count reset on restart'],
            method: ['Release logic copied from another variant'],
            material: [],
            measurement: ['No screw count check at release'],
            environment: [],
          },
        },
        verifiedBy: 'Reproduced on station 30 with a forced fault and restart',
      },
      d5Actions: [
        {
          action: 'Count screws per part serial number on station 30',
          owner: 'Priya Nair',
          due: isoDay(b, -30),
          addresses: 'occurrence',
        },
        {
          action: 'Block release unless four tightening results are OK',
          owner: 'Priya Nair',
          due: isoDay(b, -28),
          addresses: 'escape',
        },
      ],
      d6Implementation: [
        {
          actionIndex: 0,
          implementedOn: isoDay(b, -29),
          effectiveness: 'Ten forced restarts, four screws on every part',
        },
        {
          actionIndex: 1,
          implementedOn: isoDay(b, -27),
          effectiveness:
            'Parts with three screws blocked in the validation test',
        },
      ],
      d7Prevention: {
        pfmeaReviewed: true,
        controlPlanReviewed: true,
        lessonsLearned: 'Release logic is validated per variant, never copied',
        similarProducts: 'Station 30 programs for all pump assemblies',
      },
      d8Closure: { closedOn: isoDay(b, -6), teamRecognised: true },
    }),
  },
];

/**
 * Review due dates (days from the seed date) of the controlled documents, by
 * document id. Records (complaints, audit reports, review minutes) and the price
 * agreement are not reviewed periodically and get none.
 */
export const DEMO_REVIEW_DUE: Readonly<Record<string, number>> = {
  'PR-QA-07': -5,
  'PR-QA-08': 11,
  'WI-ASM-021': 24,
  'PR-QA-12': -18,
  'PR-PUR-02': 37,
  'WI-MCH-014': 52,
  'PR-QA-15': 66,
  'PR-QA-14': 88,
  'CP-HSG-100': 95,
  'PR-ENG-03': 120,
  'QM-001': 140,
  'PR-LOG-03': 155,
  'PR-DOC-01': 180,
  'PR-HR-04': 210,
  'PR-MNT-02': 240,
  'PR-PRD-05': 270,
  'RQ-001': 300,
  'SQM-001': 330,
};

/**
 * The seeded programme plans process-based QMS audits (IATF 16949 9.2.2.2);
 * manufacturing-process and product audits are not planned by this tool.
 */
export const DEMO_PROGRAMME_NAME = 'IATF 16949 QMS audit programme';

/** When the seeded programme was planned: its row and its audit-trail entry share it. */
const PROGRAM_PLANNED = { daysAgo: 6, at: '09:30' } as const;

/** Last saves of the two edited PFMEAs: each report and its audit-trail entry share them. */
const HSG_100_SAVED = { daysAgo: 4, at: '17:10' } as const;
const ASM_210_SAVED = { daysAgo: 1, at: '16:05' } as const;

/** A local time of day, some days before the seed's base date. */
export function trailTime(
  base: Date,
  moment: { daysAgo: number; at: string },
): Date {
  const [hours, minutes] = moment.at.split(':').map(Number);
  const when = new Date(base.getTime() - moment.daysAgo * MS_PER_DAY);
  when.setHours(hours ?? 0, minutes ?? 0, 0, 0);
  // Seeded early in the morning, "today at 08:12" would lie in the future:
  // such an entry moves to the day before, so the trail never runs ahead of now.
  if (when.getTime() > base.getTime())
    when.setTime(when.getTime() - MS_PER_DAY);
  return when;
}

/** IATF 16949 audit programme request for the Riverton plant, starting in the seed month. */
export function demoAuditRequest(base: Date): AuditProgramRequest {
  return {
    standard: 'IATF16949',
    startMonth: isoMonth(base),
    months: 12,
    processes: [
      {
        id: 'MGT',
        name: 'Management',
        department: 'Management',
        ownerId: 'a-okafor',
        risk: 'medium',
        clauses: [
          '4.1',
          '4.2',
          '4.4',
          '5.2',
          '5.3',
          '6.1',
          '6.2',
          '9.3',
          '10.3',
        ],
      },
      {
        id: 'ENG',
        name: 'Engineering',
        department: 'Engineering',
        ownerId: 'a-nair',
        risk: 'medium',
        clauses: ['8.2', '8.3', '8.3.3.3', '6.1'],
      },
      {
        id: 'PUR',
        name: 'Purchasing',
        department: 'Purchasing',
        ownerId: 'a-reed',
        risk: 'medium',
        clauses: ['8.4', '9.1.2'],
      },
      {
        id: 'MCH',
        name: 'Machining',
        department: 'Production',
        ownerId: 'a-weber',
        risk: 'high',
        clauses: ['8.5.1', '8.5.1.1', '7.1.5', '7.1.5.1.1', '8.5.6', '9.1.1.1'],
      },
      {
        id: 'ASM',
        name: 'Assembly',
        department: 'Production',
        ownerId: 'o-sofia-marin',
        risk: 'high',
        // 7.1.5.1.1: the OP 50 leak tester is a measurement system in the control plan.
        clauses: ['8.5.1', '8.5.1.1', '7.1.5.1.1', '8.6', '8.7', '8.7.1.4'],
      },
      {
        id: 'LOG',
        name: 'Logistics',
        department: 'Logistics',
        ownerId: 'o-lena-brandt',
        risk: 'low',
        clauses: ['8.5.2', '7.5'],
      },
      {
        id: 'QA',
        name: 'Quality assurance',
        department: 'Quality',
        ownerId: 'a-okafor',
        risk: 'high',
        clauses: [
          '8.7',
          '10.2',
          '10.2.3',
          '10.2.4',
          '9.1.1',
          '7.5',
          '9.2',
          '9.2.2.3',
          // The metrology laboratory belongs to quality assurance.
          '7.1.5.2.1',
          '7.1.5.3.1',
          '7.1.5.3.2',
        ],
      },
      {
        id: 'HR',
        name: 'Human resources',
        department: 'HR',
        ownerId: 'o-grace-lee',
        risk: 'low',
        clauses: ['7.2'],
      },
    ],
    auditors: [
      {
        id: 'a-okafor',
        name: 'Maya Okafor',
        department: 'Quality',
        standards: ['ISO9001', 'IATF16949'],
        maxAuditsPerMonth: 2,
      },
      {
        id: 'a-nair',
        name: 'Priya Nair',
        department: 'Engineering',
        standards: ['ISO9001', 'IATF16949'],
        maxAuditsPerMonth: 1,
      },
      {
        id: 'a-weber',
        name: 'Jonas Weber',
        department: 'Production',
        standards: ['ISO9001'],
        maxAuditsPerMonth: 1,
      },
      // Auditors hold High clearance, so they can read every record they audit.
      {
        id: 'a-reed',
        name: 'Daniel Reed',
        department: 'Purchasing',
        standards: ['ISO9001', 'IATF16949'],
        maxAuditsPerMonth: 1,
      },
    ],
  };
}

export interface DemoPfmea {
  /** The code seeded actions use to cite a row: "PFMEA <code> row N". */
  code: string;
  process: string;
  product: string;
  defects: string[];
  rows: PfmeaDraftRow[];
  /** Days before the base date the PFMEA was created, so the list is not all one day. */
  createdDaysAgo: number;
  /** When it was last saved; its "Saved PFMEA" audit-trail entry shares the moment. */
  revised?: { daysAgo: number; at: string };
}

/**
 * The HSG-100 housing PFMEA the seeded PFMEA actions refer to ("PFMEA HSG-100
 * row N"). Ratings are written here; Action Priority is computed on seeding.
 */
export const DEMO_PFMEA: DemoPfmea = {
  code: 'HSG-100',
  createdDaysAgo: 210,
  revised: HSG_100_SAVED,
  process: 'HSG-100 housing line',
  product: 'HSG-100 pump housing',
  defects: [
    'Bore diameter out of tolerance',
    'O-ring missing or damaged',
    'Leak rate above limit',
    'Machining residue in ports',
  ],
  rows: [
    {
      processStep: 'OP 10 Turning',
      processFunction: 'Turn flange face to 12.0 ± 0.05 mm',
      failureMode: 'Flange thickness under minimum',
      failureEffect:
        'Cover gasket not compressed; housing leaks at the customer leak test',
      failureCause: 'Wrong tool offset after insert change',
      preventionControl: 'Offset set-up sheet per insert change',
      detectionControl: 'Micrometer check, first part and 1 per 50',
      severity: 8,
      occurrence: 3,
      detection: 7,
    },
    {
      processStep: 'OP 10 Turning',
      processFunction: 'Chamfer bore entry 0.5 x 45 deg',
      failureMode: 'Chamfer missing',
      failureEffect:
        'O-ring cut at OP 40; housing leaks at the customer leak test',
      failureCause: 'Chamfer tool broken',
      preventionControl: 'Tool life counter on chamfer tool',
      detectionControl: 'Visual check at OP 40 before insertion',
      severity: 8,
      occurrence: 3,
      detection: 8,
    },
    {
      processStep: 'OP 20 Boring',
      processFunction: 'Bore 32.000 +0.025 mm for shaft seat',
      failureMode: 'Bore diameter oversize',
      failureEffect: 'Shaft runs loose; noise and early wear at the vehicle',
      failureCause: 'Thermal growth of spindle at shift start',
      preventionControl: 'Spindle warm-up cycle of 10 min',
      // Re-rated after the oversize complaint (8D-2026-019): sampling missed a lot.
      detectionControl: 'Air gauge, 1 part per 50',
      severity: 8,
      occurrence: 4,
      detection: 7,
    },
    {
      processStep: 'OP 20 Boring',
      processFunction: 'Bore 32.000 +0.025 mm for shaft seat',
      failureMode: 'Bore diameter undersize after tool change',
      failureEffect: 'Shaft cannot be pressed in at the customer line',
      failureCause: 'New boring insert not compensated',
      preventionControl: 'Tool change instruction for OP 20',
      detectionControl: 'Bore gauge on first part after tool change',
      severity: 7,
      occurrence: 4,
      detection: 7,
    },
    {
      processStep: 'OP 20 Boring',
      processFunction: 'Achieve Ra 0.8 in seal bore',
      failureMode: 'Surface roughness above Ra 0.8',
      failureEffect: 'Seal wears; housing leaks in field use',
      failureCause: 'Worn finishing insert',
      preventionControl: 'Insert changed every 400 parts',
      detectionControl: 'Profilometer, 1 part per shift',
      severity: 8,
      occurrence: 2,
      detection: 7,
    },
    {
      processStep: 'OP 20 Boring',
      processFunction: 'Keep coolant concentration at 6 to 8 %',
      failureMode: 'Coolant concentration drifts below 6 %',
      failureEffect: 'Built-up edge; bore size and finish out of tolerance',
      failureCause: 'No routine concentration check',
      preventionControl: 'Automatic coolant mixer',
      detectionControl: 'Weekly lab sample',
      severity: 8,
      occurrence: 4,
      detection: 7,
    },
    {
      processStep: 'OP 30 Washing',
      processFunction: 'Remove chips and oil from ports',
      failureMode: 'Chips left in cross-drilled port',
      failureEffect: 'Contamination of the customer hydraulic circuit',
      failureCause: 'Wash nozzle blocked',
      preventionControl: 'Nozzle cleaning each shift',
      detectionControl: 'Gravimetric cleanliness test, 1 part per week',
      severity: 6,
      occurrence: 5,
      detection: 7,
    },
    {
      processStep: 'OP 40 O-ring assembly',
      processFunction: 'Fit O-ring 28 x 2 in groove',
      failureMode: 'O-ring twisted or cut',
      failureEffect: 'Housing leaks at the customer leak test',
      failureCause:
        'Worn insertion tool rolls the ring over the groove edge; tool life not counted',
      preventionControl: 'Visual check of the insertion tool at tool change',
      detectionControl:
        'Leak test OP 50, 100 %; small cuts can pass at 3 bar (the limit rejects pinched rings since 8D-2026-017)',
      severity: 8,
      occurrence: 4,
      detection: 7,
    },
    {
      processStep: 'OP 40 O-ring assembly',
      processFunction: 'Fit O-ring 28 x 2 in groove',
      failureMode: 'O-ring missing',
      failureEffect: 'Housing leaks at the customer leak test',
      failureCause: 'Operator skips insertion after interruption',
      preventionControl: 'Work instruction for OP 40',
      detectionControl: 'Leak test OP 50, 100 %; a missing ring leaks grossly',
      severity: 8,
      occurrence: 3,
      detection: 4,
    },
    {
      processStep: 'OP 50 Leak test',
      processFunction: 'Reject housings leaking above 2 cc/min at 3 bar',
      failureMode: 'Leaking housing passes the test',
      failureEffect: 'Leak at the customer; complaint and containment',
      failureCause: 'Leak-rate reading drifts with temperature',
      preventionControl: 'Temperature compensation in tester',
      detectionControl: 'Master part check, weekly',
      severity: 8,
      occurrence: 5,
      detection: 7,
    },
    {
      // Added from the 8D-2026-017 escape analysis.
      processStep: 'OP 50 Leak test',
      processFunction: 'Reject housings leaking above 2 cc/min at 3 bar',
      failureMode: 'Leaking housing passes the test',
      failureEffect: 'Leak at the customer; complaint and containment',
      failureCause:
        'Test limit copied from another variant; program changes not validated',
      preventionControl: 'None: program changes have no change control',
      detectionControl: 'Master part check, weekly',
      severity: 8,
      // No prevention control at all, so occurrence is rated high.
      occurrence: 8,
      detection: 7,
    },
  ],
};

const ASM_210: DemoPfmea = {
  code: 'ASM-210',
  createdDaysAgo: 200,
  revised: ASM_210_SAVED,
  process: 'ASM-210 cover assembly',
  product: 'ASM-210 pump cover',
  defects: [
    'Bearing not fully seated',
    'Cover screws under-torqued',
    'Gasket misaligned',
  ],
  rows: [
    {
      processStep: 'Station 10 Bearing press',
      processFunction: 'Press bearing to depth 14.0 ± 0.1 mm',
      failureMode: 'Bearing short of depth',
      failureEffect: 'Shaft axial play; noise at the vehicle',
      failureCause: 'Press stop block worn',
      preventionControl: 'Stop block in the preventive maintenance plan',
      detectionControl: 'Depth gauge, 1 part per hour',
      severity: 7,
      occurrence: 4,
      detection: 6,
    },
    {
      processStep: 'Station 30 Cover screwing',
      processFunction: 'Tighten 4 cover screws to 9 Nm',
      failureMode: 'Screw missing',
      failureEffect: 'Cover loosens; coolant leak at the customer',
      failureCause:
        'Part tracking not enabled on station 30, so a program restart skips a screw',
      preventionControl: 'Restart procedure in the station 30 work instruction',
      detectionControl: 'Release checks the last tightening result only',
      severity: 9,
      occurrence: 3,
      detection: 8,
    },
    {
      processStep: 'Station 30 Cover screwing',
      processFunction: 'Tighten 4 cover screws to 9 Nm',
      failureMode: 'Screw under-torqued',
      failureEffect: 'Cover loosens; coolant leak at the customer',
      failureCause: 'Nutrunner torque drifts between calibrations',
      preventionControl: 'Nutrunner calibration every 6 months',
      detectionControl: 'Torque audit with a wrench, 1 part per shift',
      severity: 9,
      occurrence: 4,
      detection: 6,
    },
    {
      processStep: 'Station 20 Gasket placement',
      processFunction: 'Seat gasket fully in the cover groove',
      failureMode: 'Gasket out of groove',
      failureEffect: 'Leak at end-of-line test; rework',
      failureCause: 'Gasket placed by hand without a locating fixture',
      preventionControl: 'Groove geometry centres the gasket',
      detectionControl: 'Leak test, 100 %',
      severity: 7,
      occurrence: 3,
      detection: 3,
    },
    {
      processStep: 'Station 40 Marking',
      processFunction: 'Laser-mark date code on the cover',
      failureMode: 'Date code unreadable',
      failureEffect: 'Traceability lost for the batch',
      failureCause: 'Laser lens contaminated',
      preventionControl: 'Lens cleaning each shift',
      detectionControl: 'Vision check of the code, 100 %',
      severity: 4,
      occurrence: 3,
      detection: 4,
    },
  ],
};

const PKG_050: DemoPfmea = {
  code: 'PKG-050',
  createdDaysAgo: 8,
  process: 'PKG-050 packaging and labelling',
  product: 'Shipping packaging, all housings',
  defects: ['Wrong part number on label', 'Short quantity in box'],
  rows: [
    {
      processStep: 'Label printing',
      processFunction: 'Print the customer label for the packed part number',
      failureMode: 'Label shows the wrong part number',
      failureEffect: 'Wrong part delivered; customer line stop',
      failureCause: 'Label template selected by hand from a list',
      preventionControl: 'Template list sorted by part number',
      detectionControl: 'Packer compares label with the part drawing number',
      severity: 8,
      occurrence: 3,
      detection: 5,
    },
    {
      processStep: 'Packing',
      processFunction: 'Pack 48 housings per box',
      failureMode: 'Box packed with fewer than 48 parts',
      failureEffect: 'Customer short shipment; claim',
      failureCause: 'Count interrupted at shift change',
      preventionControl: 'Layer pads hold 12 parts each',
      detectionControl: 'Box weight check against the nominal weight',
      severity: 5,
      occurrence: 4,
      detection: 5,
    },
    {
      processStep: 'Packing',
      processFunction: 'Separate parts with dunnage between layers',
      failureMode: 'Layer separator missing',
      failureEffect: 'Sealing faces damaged in transit; leak at the customer',
      failureCause: 'Separator stock runs out at the station',
      preventionControl: 'Kanban for separators',
      detectionControl: 'Visual check by the packer only',
      severity: 6,
      occurrence: 4,
      detection: 7,
    },
  ],
};

const BR_100: DemoPfmea = {
  code: 'BR-100',
  createdDaysAgo: 41,
  process: 'BR-100 bracket line',
  product: 'BR-100 mounting bracket',
  defects: ['Hole position out of tolerance', 'Burr on cut edges'],
  rows: [
    {
      processStep: 'OP 10 Laser cutting',
      processFunction: 'Cut mounting holes at position ± 0.2 mm',
      failureMode: 'Hole position out of tolerance',
      failureEffect: 'Bracket cannot be bolted at the customer',
      failureCause: 'Sheet not square on the cutting table',
      preventionControl: 'Corner stops on the table',
      detectionControl: 'Go/no-go pin gauge, first and last part of the batch',
      severity: 8,
      occurrence: 2,
      detection: 7,
    },
    {
      processStep: 'OP 20 Bending',
      processFunction: 'Bend flange to 90 ± 1 deg',
      failureMode: 'Bend angle out of tolerance',
      failureEffect: 'Bracket fitted with force; stress at the mounting point',
      failureCause: 'Springback varies between coil batches',
      preventionControl: 'Bending program per material batch',
      detectionControl: 'Angle gauge, 1 part per 50',
      severity: 6,
      occurrence: 4,
      detection: 5,
    },
    {
      processStep: 'OP 30 Deburring',
      processFunction: 'Remove burrs from cut edges',
      failureMode: 'Burr left on edge',
      failureEffect: 'Cut hazard for the assembler; paint defect',
      failureCause: 'Deburring brush worn',
      preventionControl: 'Brush replaced every 5,000 parts',
      detectionControl: 'Visual check against the burr standard',
      severity: 5,
      occurrence: 3,
      detection: 4,
    },
    {
      processStep: 'OP 40 Oiling',
      processFunction: 'Apply corrosion-protection oil',
      failureMode: 'Bracket not oiled',
      failureEffect: 'Surface rust before assembly',
      failureCause: 'Oil nozzle blocked',
      preventionControl: 'Nozzle check at start of shift',
      detectionControl: 'Visual check of the oil film',
      severity: 4,
      occurrence: 2,
      detection: 3,
    },
  ],
};

const STEP6_STATUS: Record<ActionStatus, PfmeaActionStatus> = {
  open: 'open',
  in_progress: 'implementation_pending',
  done: 'completed',
};

/**
 * The PFMEA's rows with step 6 filled from the seeded actions that cite them,
 * as the team would record the actions they planned on the form.
 */
export function withPlannedActions(
  pfmea: DemoPfmea,
  base: Date,
): PfmeaDraftRow[] {
  return pfmea.rows.map((row, index) => {
    const action = DEMO_ACTIONS.find(
      (a) => a.sourceRef === `PFMEA ${pfmea.code} row ${index + 1}`,
    );
    if (!action?.step6) return row;
    return {
      ...row,
      [action.step6 === 'prevention' ? 'preventionAction' : 'detectionAction']:
        action.title,
      responsible: action.owner,
      targetDate: isoDay(base, action.dueInDays),
      actionStatus: STEP6_STATUS[action.status],
      ...(action.result
        ? {
            actionTaken: action.result.taken,
            completionDate:
              action.completedInDays === undefined
                ? undefined
                : isoDay(base, action.completedInDays),
            revisedSeverity: action.result.revised.severity,
            revisedOccurrence: action.result.revised.occurrence,
            revisedDetection: action.result.revised.detection,
          }
        : {}),
    };
  });
}

/** "PFMEA HSG-100 row 4" -> { code: 'HSG-100', row: 4 }; anything else -> null. */
export function pfmeaCitation(
  sourceRef: string,
): { code: string; row: number } | null {
  const match = /^PFMEA (\S+) row (\d+)$/.exec(sourceRef);
  return match ? { code: match[1]!, row: Number(match[2]) } : null;
}

/** Every seeded PFMEA, newest first. */
export const DEMO_PFMEAS: readonly DemoPfmea[] = [
  DEMO_PFMEA,
  ASM_210,
  PKG_050,
  BR_100,
];

/**
 * Insert the workspace records as `creatorId` (the quality manager). Records
 * outlive their creator (migration 20261222001000), so removeDemo deletes them
 * explicitly.
 */
export async function seedWorkspace(
  admin: SupabaseClient,
  creatorId: string,
  base: Date,
  log: (m: string) => void,
): Promise<void> {
  const reports = DEMO_EIGHT_DS.map((d) => {
    const report = EightDReportSchema.parse(d.report(base));
    return {
      reference: d.reference,
      title: d.title,
      customer: report.complaint.customer,
      part: report.complaint.part,
      received_on: report.complaint.receivedOn,
      report,
      closed_on:
        d.closedInDays === undefined ? null : isoDay(base, d.closedInDays),
      created_by: creatorId,
    };
  });
  const { data: reportIds, error: reportError } = await admin
    .from('eight_d_reports')
    .insert(reports)
    .select('id, reference');
  if (reportError)
    throw new Error(`Could not seed 8D reports: ${reportError.message}`);

  const request = demoAuditRequest(base);
  const program = planAuditProgram(request);
  const { error: programError } = await admin.from('audit_programs').insert({
    title: `${DEMO_PROGRAMME_NAME} ${request.startMonth}`,
    standard: request.standard,
    request,
    program,
    created_by: creatorId,
    // The same moment as its audit-trail entry, so the page and the trail agree.
    created_at: trailTime(base, PROGRAM_PLANNED).toISOString(),
  });
  if (programError)
    throw new Error(
      `Could not seed the audit programme: ${programError.message}`,
    );

  // Seeded as the server writes it: rows validated and AP computed by @kit/quality.
  const pfmeas = DEMO_PFMEAS.map((p) => {
    const validated = validatePfmeaRows(withPlannedActions(p, base));
    if (validated.invalid.length > 0)
      throw new Error(`The demo PFMEA ${p.code} has invalid rows.`);
    const created = new Date(base.getTime() - p.createdDaysAgo * MS_PER_DAY);
    return {
      user_id: creatorId,
      process: p.process,
      product: p.product,
      defects: p.defects.map((description) => ({ description })),
      rows: withRowIds(validated.rows),
      invalid_rows: [],
      ap_table_id: DEFAULT_AP_TABLE.id,
      created_at: created.toISOString(),
      updated_at: (p.revised
        ? trailTime(base, p.revised)
        : created
      ).toISOString(),
    };
  });
  const { data: pfmeaIds, error: pfmeaError } = await admin
    .from('pfmea_reports')
    .insert(pfmeas)
    .select('id, process, rows');
  if (pfmeaError)
    throw new Error(`Could not seed the PFMEAs: ${pfmeaError.message}`);
  const reportByCode = new Map(
    DEMO_PFMEAS.map((p) => [
      p.code,
      (
        pfmeaIds as Array<{
          id: string;
          process: string;
          rows: Array<{ id: string }>;
        }>
      ).find((r) => r.process === p.process),
    ]),
  );
  const eightDIdByReference = new Map(
    (reportIds ?? []).map((r) => [r.reference, r.id]),
  );

  // An action on a PFMEA row points at that row by its stable id; the cockpit reads its AP from there.
  // An action raised by an 8D points at the report, so it is read under that report's clearance.
  const actions = DEMO_ACTIONS.map((a) => {
    const cited = pfmeaCitation(a.sourceRef);
    const report = cited ? reportByCode.get(cited.code) : undefined;
    const rowId = cited ? report?.rows[cited.row - 1]?.id : undefined;
    if (a.source === 'pfmea' && (!report || !rowId))
      throw new Error(`The action "${a.title}" cites no seeded PFMEA row.`);
    const eightDId =
      a.source === '8d'
        ? eightDIdByReference.get(a.sourceRef.split(' ')[0] ?? '')
        : undefined;
    if (a.source === '8d' && !eightDId)
      throw new Error(`The action "${a.title}" cites no seeded 8D report.`);
    return {
      title: a.title,
      process: a.process,
      source: a.source,
      source_ref: a.sourceRef,
      pfmea_report_id: report?.id ?? null,
      pfmea_row_id: rowId ?? null,
      eight_d_report_id: eightDId ?? null,
      owner_name: a.owner,
      due_date: isoDay(base, a.dueInDays),
      status: a.status,
      completed_on:
        a.status === 'done'
          ? isoDay(base, a.completedInDays ?? a.dueInDays)
          : null,
      created_by: creatorId,
    };
  });
  const { error: actionError } = await admin
    .from('quality_actions')
    .insert(actions);
  if (actionError)
    throw new Error(`Could not seed actions: ${actionError.message}`);

  for (const [docId, days] of Object.entries(DEMO_REVIEW_DUE)) {
    // Escape LIKE wildcards in the id; a document that is not found is an error, not a silent skip.
    const pattern = `${docId.replace(/[\\%_]/g, (c) => `\\${c}`)} %`;
    const { data, error } = await admin
      .from('documents')
      .update({ review_due: isoDay(base, days) })
      .like('title', pattern)
      .select('id');
    if (error)
      throw new Error(
        `Could not set the review date of ${docId}: ${error.message}`,
      );
    if (!data?.length)
      throw new Error(
        `No demo document titled "${docId} ..." for its review date.`,
      );
  }
  log(
    `Seeded ${actions.length} actions, ${reports.length} 8D reports, ${pfmeas.length} PFMEAs (${pfmeas.reduce((n, p) => n + p.rows.length, 0)} rows), 1 audit programme (${program.audits.length} audits) and ${Object.keys(DEMO_REVIEW_DUE).length} review dates.`,
  );
}

/** One audit-trail entry, written in the format of the route that records `action`. */
export interface DemoTrailEntry {
  /** Local part of the demo user's email (see DEMO_USERS in demo-seed.ts). */
  who: string;
  action: string;
  /** The detail text, or a function of the seed date when it names seeded records. */
  detail: string | ((base: Date) => string);
  daysAgo: number;
  /** Local time of day, HH:MM. */
  at: string;
}

/**
 * Two weeks of activity by the demo team, so the audit trail shows several
 * people and actions. Every action name and detail format matches what the
 * API routes write (grep "action: '" under apps/web/app/api).
 */
export const DEMO_AUDIT_TRAIL: readonly DemoTrailEntry[] = [
  {
    who: 'tomas.reyes',
    action: 'chat_query',
    detail: 'Which gauges need an MSA study before PPAP submission?',
    daysAgo: 0,
    at: '09:12',
  },
  {
    who: 'lena.brandt',
    action: 'chat_query',
    detail:
      'What do I do when the leak tester reads above the limit twice in a row?',
    daysAgo: 0,
    at: '08:41',
  },
  {
    who: 'priya.nair',
    action: 'pfmea_edit',
    detail: `Saved PFMEA ${ASM_210.process} / ${ASM_210.product} (${ASM_210.rows.length} rows)`,
    ...ASM_210_SAVED,
  },
  {
    who: 'maya.okafor',
    action: 'eight_d_edit',
    detail: 'Saved 8D-2026-017',
    daysAgo: 1,
    at: '14:30',
  },
  {
    who: 'maya.okafor',
    action: '8d_root_cause',
    detail: 'Drafted D4 for 8D-2026-017: HSG-100 pump housing',
    daysAgo: 13,
    at: '11:18',
  },
  {
    who: 'jonas.weber',
    action: 'chat_query',
    detail: 'How often must the air gauge for the bore diameter be mastered?',
    daysAgo: 2,
    at: '10:02',
  },
  {
    who: 'maya.okafor',
    action: 'eight_d_create',
    detail: 'Opened 8D-2026-021: Burr on bracket mounting hole',
    daysAgo: 1,
    at: '08:55',
  },
  {
    who: 'tomas.reyes',
    action: 'verify_document',
    detail:
      'Checked WI-ASM-021-torque-verification.md against 7.1.5, 7.1.5.2, 8.5.1',
    daysAgo: 3,
    at: '15:40',
  },
  {
    who: 'sofia.marin',
    action: 'chat_query',
    detail: 'Who approves a deviation to run with a gauge out of calibration?',
    daysAgo: 3,
    at: '13:22',
  },
  {
    who: 'jonas.weber',
    action: 'pfmea_edit',
    detail: `Saved PFMEA ${DEMO_PFMEA.process} / ${DEMO_PFMEA.product} (${DEMO_PFMEA.rows.length} rows)`,
    ...HSG_100_SAVED,
  },
  {
    who: 'jonas.weber',
    action: 'export_document',
    detail:
      'Exported PFMEA HSG-100 housing line / HSG-100 pump housing as Excel',
    daysAgo: 4,
    at: '17:14',
  },
  {
    who: 'daniel.reed',
    action: 'chat_query',
    detail: 'What must a new resin supplier submit before the first delivery?',
    daysAgo: 5,
    at: '11:47',
  },
  {
    who: 'maya.okafor',
    action: 'audit_program_plan',
    detail: (base) => {
      const request = demoAuditRequest(base);
      return `Planned ${DEMO_PROGRAMME_NAME} ${request.startMonth} (${planAuditProgram(request).audits.length} audits)`;
    },
    daysAgo: PROGRAM_PLANNED.daysAgo,
    at: PROGRAM_PLANNED.at,
  },
  {
    who: 'maya.okafor',
    action: 'document_reindex',
    detail: 'Re-indexed: PR-QA-15 Internal Audit',
    daysAgo: 6,
    at: '09:05',
  },
  {
    who: 'tomas.reyes',
    action: 'eight_d_create',
    detail: 'Opened 8D-2026-019: Bore diameter above tolerance on lot 26-1182',
    daysAgo: 4,
    at: '09:12',
  },
  {
    who: 'tomas.reyes',
    action: 'eight_d_edit',
    detail: 'Saved 8D-2026-019',
    daysAgo: 3,
    at: '16:22',
  },
  {
    who: 'grace.lee',
    action: 'chat_query',
    detail:
      'Which training records does an auditor need to check for a new operator?',
    daysAgo: 7,
    at: '10:15',
  },
  {
    who: 'priya.nair',
    action: 'pfmea_generation',
    detail:
      'PFMEA: PKG-050 packaging and labelling / Shipping packaging, all housings',
    daysAgo: 8,
    at: '14:03',
  },
  {
    who: 'maya.okafor',
    action: 'eight_d_edit',
    detail: 'Saved 8D-2026-014 (closed)',
    daysAgo: 6,
    at: '15:51',
  },
  {
    who: 'lena.brandt',
    action: 'chat_query',
    detail:
      'Where is the reaction plan for a torque reading below the minimum?',
    daysAgo: 10,
    at: '07:58',
  },
  {
    who: 'tomas.reyes',
    action: 'checklist_generation',
    detail: 'Checklist: IATF 16949 — Machining',
    daysAgo: 11,
    at: '13:36',
  },
  {
    who: 'maya.okafor',
    action: 'document_upload',
    detail:
      'Uploaded: MR-2026-09 Management Review Minutes, September 2026 (High criticality)',
    daysAgo: 12,
    at: '10:20',
  },
  {
    who: 'sofia.marin',
    action: 'export_document',
    detail: 'Exported IATF 16949 checklist, Machining as PDF',
    daysAgo: 13,
    at: '16:44',
  },
];

/** Insert DEMO_AUDIT_TRAIL; `userIds` maps demo emails to user ids. */
export async function seedAuditTrail(
  admin: SupabaseClient,
  userIds: ReadonlyMap<string, string>,
  emailDomain: string,
  base: Date,
  log: (m: string) => void,
): Promise<void> {
  const rows = DEMO_AUDIT_TRAIL.map((entry) => {
    const userId = userIds.get(`${entry.who}@${emailDomain}`);
    if (!userId)
      throw new Error(
        `The audit trail names an unknown demo user: ${entry.who}`,
      );
    const when = trailTime(base, entry);
    const detail =
      typeof entry.detail === 'function' ? entry.detail(base) : entry.detail;
    return {
      user_id: userId,
      action: entry.action,
      query: detail,
      created_at: when.toISOString(),
    };
  });
  const { error } = await admin.from('audit_trail').insert(rows);
  if (error)
    throw new Error(`Could not seed the audit trail: ${error.message}`);
  log(`Seeded ${rows.length} audit-trail entries.`);
}
