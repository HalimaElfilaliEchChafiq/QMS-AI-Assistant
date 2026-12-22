import { HIGH_CONFIDENCE_PROBABILITY } from '@kit/llm/confidence';

import { Tag, humanise } from '~/components/quality/pills';

/**
 * Answer confidence from the calibrated abstention model (reports/abstention.md):
 * the level maps the model's probability that the retrieved passages answer the
 * question. Shown as a neutral tag: amber, green and red stay reserved for
 * Action Priority and workflow status, and the bar glyph for criticality.
 */
const LEVELS = ['high', 'medium', 'low'] as const;
type Level = (typeof LEVELS)[number];

const HIGH_PERCENT = Math.round(HIGH_CONFIDENCE_PROBABILITY * 100);

/** What each level means and what to do with it (packages/llm/src/confidence.ts). */
const MEANING: Record<Level, string> = {
  high: `The calibrated model gives at least ${HIGH_PERCENT} % probability that the cited passages answer the question.`,
  medium: `Above the abstention threshold but below ${HIGH_PERCENT} %: read the cited passages before relying on the answer.`,
  low: 'The retrieved passages probably do not answer the question, so no answer was given.',
};

export function ConfidenceBadge({ level }: { level: string | null }) {
  if (!level) return null;
  const known: Level = (LEVELS as readonly string[]).includes(level)
    ? (level as Level)
    : 'low';
  return (
    <span title={MEANING[known]} className="inline-flex">
      <Tag>{humanise(known)} confidence</Tag>
    </span>
  );
}
