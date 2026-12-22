import { cn } from '@kit/ui/utils';

/**
 * Answer confidence from the calibrated abstention model (reports/abstention.md):
 * the level maps the model's probability that the retrieved passages answer the question.
 */
const LEVELS: Record<string, { label: string; className: string }> = {
  high: { label: 'High confidence', className: 'bg-success-subtle text-success' },
  medium: { label: 'Medium confidence', className: 'bg-warning-subtle text-warning' },
  low: { label: 'Low confidence', className: 'bg-danger-subtle text-danger' },
};

export function ConfidenceBadge({ level }: { level: string | null }) {
  if (!level) return null;
  const style = LEVELS[level] ?? LEVELS.low!;
  return (
    <span className={cn('inline-flex h-5 items-center rounded-sm px-1.5 text-xs font-medium', style.className)} title="Calibrated probability that the retrieved passages answer the question">
      {style.label}
    </span>
  );
}
