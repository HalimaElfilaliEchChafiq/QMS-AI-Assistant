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

/** AIAG-VDA Action Priority, colour-coded; the letter keeps it readable without colour. */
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
        'inline-flex h-5 min-w-14 items-center justify-center gap-1 rounded-sm px-1.5 text-xs font-medium',
        STYLE[ap],
        className,
      )}
      title={`Action Priority ${LABEL[ap]}`}
    >
      <span className="font-mono font-semibold" aria-hidden>
        {ap}
      </span>
      <span>{LABEL[ap]}</span>
    </span>
  );
}

export function apLabel(ap: ActionPriority): string {
  return LABEL[ap];
}
