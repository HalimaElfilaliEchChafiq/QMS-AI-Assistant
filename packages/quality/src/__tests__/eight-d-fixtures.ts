/**
 * Shared 8D fixtures: a valid root-cause analysis and a report in which every
 * discipline is complete. Used by the @kit/quality tests and the web route tests.
 */
import type { EightDReportInput, RootCauseAnalysis } from '../eight-d';

export const analysis: RootCauseAnalysis = {
  occurrence: {
    problem: 'Bearing pressed 0.3 mm short of depth on water pump housing',
    steps: [
      {
        why: 'Why was the bearing short of depth?',
        because: 'The press stopped before the programmed stroke.',
      },
      {
        why: 'Why did the press stop early?',
        because: 'The mechanical stop block was worn by 0.3 mm.',
      },
      {
        why: 'Why was the stop block worn?',
        because: 'The block is not in the preventive maintenance plan.',
      },
    ],
  },
  escape: {
    problem: 'Short bearings were not detected at OP20',
    steps: [
      {
        why: 'Why did the force monitor not reject the parts?',
        because: 'The force window was widened during a trial.',
      },
      {
        why: 'Why was the window left wide?',
        because: 'Trial settings are not reset by a checklist.',
      },
      {
        why: 'Why is there no reset checklist?',
        because: 'The trial procedure does not cover monitoring limits.',
      },
    ],
  },
  ishikawa: {
    effect: 'Bearing short of depth',
    causes: {
      man: [],
      machine: ['Worn stop block'],
      method: ['Trial settings not reset'],
      material: [],
      measurement: ['Force window too wide'],
      environment: [],
    },
  },
};

export const complete: EightDReportInput = {
  complaint: {
    reference: 'CC-2027-014',
    customer: 'Northline Pumps',
    part: 'WP-220 housing',
    receivedOn: '2027-02-03',
  },
  d1Team: {
    leader: 'Quality engineer',
    members: [
      { name: 'A. Moreau', role: 'Quality' },
      { name: 'K. Brandt', role: 'Production' },
    ],
  },
  d2Problem: {
    what: 'Bearing short of depth',
    where: 'Customer line',
    when: 'Week 5',
    howMany: '14 of 2,400',
    howDetected: 'Customer end-of-line noise test',
  },
  d3Containment: [
    {
      action: 'Sort stock at plant and customer',
      owner: 'Quality',
      due: '2027-02-04',
      verified: true,
    },
  ],
  d4RootCause: {
    ...analysis,
    verifiedBy: 'Defect reproduced with the worn block on the trial press',
  },
  d5Actions: [
    {
      action: 'Add stop block to preventive maintenance',
      owner: 'Maintenance',
      due: '2027-02-20',
      addresses: 'occurrence',
    },
    {
      action: 'Lock force window and add reset checklist',
      owner: 'Engineering',
      due: '2027-02-15',
      addresses: 'escape',
    },
  ],
  d6Implementation: [
    {
      actionIndex: 0,
      implementedOn: '2027-02-18',
      effectiveness: 'No short parts in 6 weeks',
    },
    {
      actionIndex: 1,
      implementedOn: '2027-02-14',
      effectiveness: 'Window audit passed',
    },
  ],
  d7Prevention: {
    pfmeaReviewed: true,
    controlPlanReviewed: true,
    lessonsLearned: 'Trial settings need a reset step',
    similarProducts: 'WP-180 and WP-300 lines checked',
  },
  d8Closure: { closedOn: '2027-04-01', teamRecognised: true },
};
