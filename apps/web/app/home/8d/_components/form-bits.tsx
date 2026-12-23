'use client';

import { useId } from 'react';

import { Plus, X } from 'lucide-react';

import { Button } from '@kit/ui/button';
import { Input } from '@kit/ui/input';
import { Label } from '@kit/ui/label';
import { Textarea } from '@kit/ui/textarea';
import { cn } from '@kit/ui/utils';

import { formatDate } from '~/components/quality/format';

/**
 * A field's value in read mode (people who may read but not edit a report):
 * plain text instead of a greyed-out input, so the report reads as a document.
 * A <p> cannot be the target of a <label>, so the value is a group named by
 * the label's id (`${id}-label`).
 */
function ReadValue({ id, value }: { id: string; value: string }) {
  return (
    <p
      id={id}
      role="group"
      aria-labelledby={`${id}-label`}
      className={cn(
        'text-sm whitespace-pre-line',
        value.trim() ? null : 'text-muted-foreground',
      )}
    >
      {value.trim() || 'Not recorded'}
    </p>
  );
}

interface FieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
}

export function TextField({
  label,
  value,
  onChange,
  disabled,
  placeholder,
  className,
  type = 'text',
  hideLabel = false,
}: FieldProps & { type?: 'text' | 'date'; hideLabel?: boolean }) {
  const id = useId();
  return (
    <div className={cn('grid gap-1.5', className)}>
      <Label
        htmlFor={disabled ? undefined : id}
        id={`${id}-label`}
        className={cn('text-xs', hideLabel && 'sr-only')}
      >
        {label}
      </Label>
      {disabled ? (
        <ReadValue
          id={id}
          value={type === 'date' && value ? formatDate(value) : value}
        />
      ) : (
        <Input
          id={id}
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="h-8 text-sm"
        />
      )}
    </div>
  );
}

/**
 * A label and an input as two cells of a two-column grid, for dense forms where a
 * stacked label above every input would repeat itself. The parent sets the grid.
 */
export function InlineTextField({
  label,
  srSuffix,
  value,
  onChange,
  disabled,
  placeholder,
  strong = false,
}: Omit<FieldProps, 'className'> & {
  srSuffix?: string;
  /** Labels the result of a chain (the root cause) in full-contrast text. */
  strong?: boolean;
}) {
  const id = useId();
  return (
    <>
      <Label
        htmlFor={disabled ? undefined : id}
        id={`${id}-label`}
        className={cn(
          'text-xs',
          strong
            ? 'text-foreground font-semibold'
            : 'text-muted-foreground font-medium',
        )}
      >
        {label}
        {srSuffix ? <span className="sr-only"> {srSuffix}</span> : null}
      </Label>
      {disabled ? (
        <ReadValue id={id} value={value} />
      ) : (
        // A one-line answer that grows to show its whole text instead of cutting it off.
        <textarea
          id={id}
          rows={1}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault();
          }}
          placeholder={placeholder}
          className="hover:border-border focus-visible:border-ring placeholder:text-muted-foreground focus-visible:ring-ring field-sizing-content min-h-8 w-full resize-none rounded-md border border-transparent bg-transparent px-3 py-1.5 text-sm leading-5 transition-colors focus-visible:ring-1 focus-visible:outline-hidden"
        />
      )}
    </>
  );
}

export function TextAreaField({
  label,
  value,
  onChange,
  disabled,
  placeholder,
  className,
}: FieldProps) {
  const id = useId();
  return (
    <div className={cn('grid gap-1.5', className)}>
      <Label
        htmlFor={disabled ? undefined : id}
        id={`${id}-label`}
        className="text-xs"
      >
        {label}
      </Label>
      {disabled ? (
        <ReadValue id={id} value={value} />
      ) : (
        <Textarea
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          rows={2}
          className="min-h-0 text-sm"
        />
      )}
    </div>
  );
}

export function CheckField({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  if (disabled)
    return (
      <p className="text-sm">
        <span className="text-muted-foreground">{label}: </span>
        {checked ? 'Yes' : 'No'}
      </p>
    );
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="accent-primary h-4 w-4"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}

export function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <Label
        htmlFor={disabled ? undefined : id}
        id={`${id}-label`}
        className="text-xs"
      >
        {label}
      </Label>
      {disabled ? (
        <ReadValue
          id={id}
          value={options.find((o) => o.value === value)?.label ?? value}
        />
      ) : (
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value as T)}
          className="border-input bg-background focus-visible:ring-ring h-8 rounded-md border px-2 text-sm focus-visible:ring-2 focus-visible:outline-none"
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

/** An editable list of rows with add and remove buttons. */
export function RowList<T>({
  items,
  onChange,
  onRemove,
  makeItem,
  renderItem,
  addLabel,
  emptyLabel,
  disabled,
  max,
  min = 0,
  layout = 'card',
}: {
  items: T[];
  onChange: (items: T[]) => void;
  /** Called instead of onChange when a row is removed, for lists other data points into. */
  onRemove?: (index: number) => void;
  makeItem: () => T;
  renderItem: (
    item: T,
    update: (item: T) => void,
    index: number,
  ) => React.ReactNode;
  addLabel: string;
  emptyLabel: string;
  disabled?: boolean;
  max?: number;
  min?: number;
  /** card: each row in a bordered box, for multi-field rows; plain: one field per row. */
  layout?: 'card' | 'plain';
}) {
  return (
    <div className="grid gap-2">
      {items.length === 0 ? (
        <p className="text-muted-foreground text-sm">{emptyLabel}</p>
      ) : null}
      {items.map((item, i) => (
        // Rows are positional (D6 refers to D5 actions by index), so the index is their key.
        <div
          key={i}
          className={
            layout === 'card'
              ? 'bg-surface-sunken/60 flex items-start gap-2 rounded-md border p-3'
              : 'flex items-center gap-1'
          }
        >
          <div className="min-w-0 flex-1">
            {renderItem(
              item,
              (next) => onChange(items.map((x, k) => (k === i ? next : x))),
              i,
            )}
          </div>
          {!disabled && items.length > min ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={cn(
                'shrink-0',
                layout === 'card' ? 'h-7 w-7' : 'text-muted-foreground h-8 w-8',
              )}
              onClick={() =>
                onRemove
                  ? onRemove(i)
                  : onChange(items.filter((_, k) => k !== i))
              }
              aria-label={`Remove row ${i + 1}`}
            >
              <X className="h-4 w-4" aria-hidden />
            </Button>
          ) : null}
        </div>
      ))}
      {!disabled && (max === undefined || items.length < max) ? (
        <Button
          type="button"
          variant={layout === 'card' ? 'outline' : 'ghost'}
          size="sm"
          className={cn(
            'justify-self-start',
            layout === 'plain' && 'text-muted-foreground -ml-2',
          )}
          onClick={() => onChange([...items, makeItem()])}
        >
          <Plus className="mr-1.5 h-4 w-4" aria-hidden />
          {addLabel}
        </Button>
      ) : null}
    </div>
  );
}
