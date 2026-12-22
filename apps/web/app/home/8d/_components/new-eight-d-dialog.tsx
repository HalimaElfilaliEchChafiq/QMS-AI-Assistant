'use client';

import { useState, useTransition } from 'react';

import { useRouter } from 'next/navigation';

import { Plus } from 'lucide-react';

import { Button } from '@kit/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@kit/ui/dialog';
import { Input } from '@kit/ui/input';
import { Label } from '@kit/ui/label';

import pathsConfig from '~/config/paths.config';
import { type NewEightD, newEightDSchema } from '~/lib/eight-d-forms';
import { sendJson } from '~/lib/send-json';

const FIELDS: Array<{
  name: keyof NewEightD;
  label: string;
  placeholder?: string;
  type?: string;
  optional?: boolean;
}> = [
  { name: 'reference', label: '8D number', placeholder: '8D-2026-020' },
  {
    name: 'complaintRef',
    label: 'Customer complaint number',
    placeholder: 'NWM-QN-45120',
    optional: true,
  },
  { name: 'title', label: 'Complaint', placeholder: 'Burr on bracket edge' },
  { name: 'customer', label: 'Customer', placeholder: 'Northwind Motors' },
  { name: 'part', label: 'Part', placeholder: 'BR-100 mounting bracket' },
  { name: 'receivedOn', label: 'Received on', type: 'date' },
];

export function NewEightDDialog({ today }: { today: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(form: FormData) {
    const parsed = newEightDSchema.safeParse(
      Object.fromEntries(
        FIELDS.map((f) => [f.name, String(form.get(f.name) ?? '')]),
      ),
    );
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Check the fields.');
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await sendJson<{ id?: string }>(
        '/api/qms/8d/reports',
        'POST',
        parsed.data,
        'The report could not be created.',
      );
      if (!result.ok || !result.body.id) {
        setError(result.ok ? 'The report could not be created.' : result.error);
        return;
      }
      setOpen(false);
      router.push(`${pathsConfig.app.eightD}/${result.body.id}`);
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus className="mr-1.5 h-4 w-4" aria-hidden />
          New 8D report
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New 8D report</DialogTitle>
          <DialogDescription>
            Record the complaint; the team, analysis and actions follow on the
            report page.
          </DialogDescription>
        </DialogHeader>
        <form
          // onSubmit, not action: a form action resets uncontrolled fields when it ends, and an error must keep what was typed.
          onSubmit={(e) => {
            e.preventDefault();
            submit(new FormData(e.currentTarget));
          }}
          className="grid gap-3"
          noValidate
        >
          {FIELDS.map((f) => (
            <div key={f.name} className="grid gap-1.5">
              <Label htmlFor={`new-8d-${f.name}`}>
                {f.label}
                {f.optional ? (
                  <span className="text-muted-foreground font-normal">
                    {' '}
                    (optional, defaults to the 8D number)
                  </span>
                ) : null}
              </Label>
              <Input
                id={`new-8d-${f.name}`}
                name={f.name}
                type={f.type ?? 'text'}
                placeholder={f.placeholder}
                defaultValue={f.name === 'receivedOn' ? today : undefined}
                required={!f.optional}
              />
            </div>
          ))}
          {error ? (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? 'Creating...' : 'Create report'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
