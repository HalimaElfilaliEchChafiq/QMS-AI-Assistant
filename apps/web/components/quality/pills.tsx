import { cn } from '@kit/ui/utils';

type Level = 'low' | 'medium' | 'high';

const LEVEL_LABEL: Record<Level, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

/**
 * Criticality of a document, clearance of a person or risk of a process. A classification, not a
 * judgement: neutral colours, with three filled bars so the level reads at a glance
 * without using the AP or status colours (docs/DESIGN.md, "Colour").
 */
export function LevelPill({
  level,
  className,
  suffix,
}: {
  level: Level;
  className?: string;
  suffix?: string;
}) {
  const filled = level === 'low' ? 1 : level === 'medium' ? 2 : 3;
  return (
    <span
      className={cn(
        'bg-muted text-foreground inline-flex h-5 items-center gap-1.5 rounded-sm px-1.5 text-xs font-medium whitespace-nowrap',
        className,
      )}
    >
      <span className="flex items-end gap-px" aria-hidden>
        {[1, 2, 3].map((bar) => (
          <span
            key={bar}
            className={cn(
              'w-[3px] rounded-[1px]',
              bar <= filled ? 'bg-foreground' : 'bg-muted-foreground/35',
            )}
            style={{ height: `${4 + bar * 2}px` }}
          />
        ))}
      </span>
      {LEVEL_LABEL[level]}
      {suffix ? ` ${suffix}` : null}
    </span>
  );
}

/** A plain neutral tag (role, document type, source). */
export function Tag({
  children,
  className,
}: React.PropsWithChildren<{ className?: string }>) {
  return (
    <span
      className={cn(
        'bg-muted text-muted-foreground inline-flex h-5 items-center rounded-sm px-1.5 text-xs font-medium',
        className,
      )}
    >
      {children}
    </span>
  );
}

export type StatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const TONE: Record<StatusTone, string> = {
  neutral: 'bg-muted text-muted-foreground',
  info: 'bg-info-subtle text-info',
  success: 'bg-success-subtle text-success',
  warning: 'bg-warning-subtle text-warning',
  danger: 'bg-danger-subtle text-danger',
};

/** The colours of a status tone, for controls that must look like a StatusPill (a status select). */
export function statusToneClass(tone: StatusTone): string {
  return TONE[tone];
}

/** Workflow status: the only other place colour is spent besides Action Priority. */
export function StatusPill({
  tone,
  children,
  className,
}: React.PropsWithChildren<{ tone: StatusTone; className?: string }>) {
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center rounded-sm px-1.5 text-xs font-medium whitespace-nowrap',
        TONE[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/** "Work instruction" for "work_instruction". */
export function humanise(value: string): string {
  const words = value.replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
