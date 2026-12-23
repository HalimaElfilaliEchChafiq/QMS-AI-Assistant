import { describe, expect, it } from 'vitest';

import { handOverTargets, referral } from '~/lib/hand-over';

describe('handOverTargets', () => {
  it('names the other documents a quoted passage hands over to, once each', () => {
    expect(
      handOverTargets(
        'Suspect stock is quarantined according to PR-QA-12; records follow PR-DOC-01 and PR-QA-12.',
        'PR-QA-08-calibration.md',
      ),
    ).toEqual(['PR-QA-12', 'PR-DOC-01']);
  });

  it('ignores the checked document itself and text without ids', () => {
    expect(
      handOverTargets(
        'As set out in PR-QA-08, labels show the due date.',
        'PR-QA-08-calibration.md',
      ),
    ).toEqual([]);
    expect(handOverTargets('Each gauge carries a label.', 'x.md')).toEqual([]);
  });

  it('reads work instructions and the quality manual', () => {
    expect(
      handOverTargets('See WI-ASM-021 and QM-001.', 'PR-QA-07-msa.md'),
    ).toEqual(['WI-ASM-021', 'QM-001']);
  });
});

describe('referral', () => {
  const finding = {
    status: 'partial',
    quote:
      'Records are kept under PR-DOC-01 Control of Documented Information.',
    explanation:
      'Missing: availability at the point of use; obsolete documents.',
  };

  it('turns the gaps of a handed-over point into points to confirm there', () => {
    expect(referral(finding, 'PR-QA-08-calibration.md')).toEqual({
      targets: ['PR-DOC-01'],
      explanation:
        'To confirm in PR-DOC-01: availability at the point of use; obsolete documents.',
    });
  });

  it('does not call a gap "Missing" inside a referred finding', () => {
    const r = referral(
      {
        ...finding,
        explanation:
          'The passage names the disposition. Missing: the decision is recorded.',
      },
      'PR-QA-08-calibration.md',
    );
    expect(r?.explanation).toBe(
      'To confirm in PR-DOC-01: The passage names the disposition. Not stated in this document: the decision is recorded.',
    );
  });

  it('leaves met findings and evidence without a hand-over alone', () => {
    expect(referral({ ...finding, status: 'met' }, 'x.md')).toBeNull();
    expect(
      referral({ ...finding, quote: 'Labels show the due date.' }, 'x.md'),
    ).toBeNull();
    expect(referral({ ...finding, quote: null }, 'x.md')).toBeNull();
  });
});
