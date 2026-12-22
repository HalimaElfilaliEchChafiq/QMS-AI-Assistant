import { cn } from '@kit/ui/utils';

import type { ActionPriority } from '~/lib/cockpit';

const LABEL: Record<ActionPriority, string> = {
  H: 'High',
  M: 'Medium',
  L: 'Low',
};

const STYLE: Record<ActionPriority, string> = {
  H: 'bg-ap-high-bg text-ap-high',
  M: 'bg-ap-medium-bg text-ap-medium',
  L: 'bg-ap-low-bg text-ap-low',
};

/**
 * AIAG-VDA Action Priority as the letter H, M or L in a fixed-width pill
 * (docs/DESIGN.md), so colour is never the only signal; screen readers and
 * the tooltip get the full word.
 */
export function ApBadge({
  ap,
  className,
}: {
  ap: ActionPriority;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'relative inline-flex h-5 w-6 items-center justify-center rounded-sm text-xs font-semibold',
        STYLE[ap],
        className,
      )}
      title={`Action Priority ${LABEL[ap]}`}
    >
      <span aria-hidden>{ap}</span>
      <span className="sr-only">{`Action Priority ${LABEL[ap]}`}</span>
    </span>
  );
}

export function apLabel(ap: ActionPriority): string {
  return LABEL[ap];
}
