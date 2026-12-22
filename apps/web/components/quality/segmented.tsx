'use client';

import { cn } from '@kit/ui/utils';

/** A compact set of mutually exclusive filter buttons, used in table filter bars. */
export function Segmented<V extends string>({
  label,
  value,
  options,
  onChange,
}: {
  /** Accessible name of the group, for example "Criticality". */
  label: string;
  value: V;
  options: ReadonlyArray<{ value: V; label: string }>;
  onChange: (value: V) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex rounded-md border p-0.5"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            'focus-visible:ring-ring h-7 rounded-sm px-2.5 text-xs font-medium tabular-nums focus-visible:ring-1 focus-visible:outline-hidden',
            value === option.value
              ? 'bg-muted text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
