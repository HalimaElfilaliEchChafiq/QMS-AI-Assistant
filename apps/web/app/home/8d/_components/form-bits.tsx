'use client';

import { useId } from 'react';

import { Plus, X } from 'lucide-react';

import { Button } from '@kit/ui/button';
import { Input } from '@kit/ui/input';
import { Label } from '@kit/ui/label';
import { Textarea } from '@kit/ui/textarea';
import { cn } from '@kit/ui/utils';

interface FieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
}

export function TextField({ label, value, onChange, disabled, placeholder, className, type = 'text' }: FieldProps & { type?: 'text' | 'date' }) {
  const id = useId();
  return (
    <div className={cn('grid gap-1.5', className)}>
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Input id={id} type={type} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} placeholder={placeholder} className="h-8 text-sm" />
    </div>
  );
}

export function TextAreaField({ label, value, onChange, disabled, placeholder, className }: FieldProps) {
  const id = useId();
  return (
    <div className={cn('grid gap-1.5', className)}>
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} placeholder={placeholder} rows={2} className="min-h-0 text-sm" />
    </div>
  );
}

export function CheckField({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" className="accent-primary h-4 w-4" checked={checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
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
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        disabled={disabled}
        className="border-input bg-background focus-visible:ring-ring h-8 rounded-md border px-2 text-sm focus-visible:ring-2 focus-visible:outline-none"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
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
}: {
  items: T[];
  onChange: (items: T[]) => void;
  /** Called instead of onChange when a row is removed, for lists other data points into. */
  onRemove?: (index: number) => void;
  makeItem: () => T;
  renderItem: (item: T, update: (item: T) => void, index: number) => React.ReactNode;
  addLabel: string;
  emptyLabel: string;
  disabled?: boolean;
  max?: number;
  min?: number;
}) {
  return (
    <div className="grid gap-2">
      {items.length === 0 ? <p className="text-muted-foreground text-sm">{emptyLabel}</p> : null}
      {items.map((item, i) => (
        <div key={i} className="bg-surface-sunken/60 flex items-start gap-2 rounded-md border p-3">
          <div className="min-w-0 flex-1">{renderItem(item, (next) => onChange(items.map((x, k) => (k === i ? next : x))), i)}</div>
          {!disabled && items.length > min ? (
            <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={() => (onRemove ? onRemove(i) : onChange(items.filter((_, k) => k !== i)))} aria-label={`Remove row ${i + 1}`}>
              <X className="h-4 w-4" aria-hidden />
            </Button>
          ) : null}
        </div>
      ))}
      {!disabled && (max === undefined || items.length < max) ? (
        <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => onChange([...items, makeItem()])}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden />
          {addLabel}
        </Button>
      ) : null}
    </div>
  );
}
