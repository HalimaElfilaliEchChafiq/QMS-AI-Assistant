import { describe, expect, it } from 'vitest';

import { handOverTargets } from '~/lib/hand-over';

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
