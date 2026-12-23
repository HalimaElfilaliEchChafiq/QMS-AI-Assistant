import { describe, expect, it } from 'vitest';

import { documentCode } from '~/lib/document-code';

describe('documentCode', () => {
  it('reads the code a file is named after', () => {
    expect(documentCode('PR-QA-08-calibration.md')).toBe('PR-QA-08');
    expect(documentCode('WI-ASM-021-torque-verification.docx')).toBe(
      'WI-ASM-021',
    );
    expect(documentCode('QM-001.pdf')).toBe('QM-001');
    expect(documentCode('pr-qa-12 nonconforming.pdf')).toBe('PR-QA-12');
  });

  it('returns null when the name does not start with a code', () => {
    expect(documentCode('calibration-PR-QA-08.md')).toBeNull();
    expect(documentCode('PR-QA-0800.md')).toBeNull();
    expect(documentCode('notes.txt')).toBeNull();
  });
});
