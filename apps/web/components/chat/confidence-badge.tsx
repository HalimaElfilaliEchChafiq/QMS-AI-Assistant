import { Tag, humanise } from '~/components/quality/pills';

/**
 * Answer confidence from the calibrated abstention model (reports/abstention.md):
 * the level maps the model's probability that the retrieved passages answer the
 * question. Shown as a neutral tag: amber, green and red stay reserved for
 * Action Priority and workflow status, and the bar glyph for criticality.
 */
const LEVELS = ['high', 'medium', 'low'] as const;
type Level = (typeof LEVELS)[number];

export function ConfidenceBadge({ level }: { level: string | null }) {
  if (!level) return null;
  const known: Level = (LEVELS as readonly string[]).includes(level)
    ? (level as Level)
    : 'low';
  return (
    <span
      title="Calibrated probability that the retrieved passages answer the question"
      className="inline-flex"
    >
      <Tag>{humanise(known)} confidence</Tag>
    </span>
  );
}
