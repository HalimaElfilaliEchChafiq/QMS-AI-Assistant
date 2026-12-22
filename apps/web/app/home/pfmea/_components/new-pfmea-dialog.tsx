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
import { Textarea } from '@kit/ui/textarea';

import pathsConfig from '~/config/paths.config';
import { sendJson } from '~/lib/send-json';

const MAX_CONCERNS = 20;

/** Start a PFMEA: the local model drafts failure chains, the server validates them and computes AP. */
export function NewPfmeaDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(form: FormData) {
    const process = String(form.get('process') ?? '').trim();
    const product = String(form.get('product') ?? '').trim();
    const concerns = String(form.get('concerns') ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (!process || !product)
      return setError('Name the process and the product.');
    if (concerns.length === 0)
      return setError('List at least one failure concern, one per line.');
    if (concerns.length > MAX_CONCERNS)
      return setError(`List at most ${MAX_CONCERNS} failure concerns.`);
    setError(null);
    startTransition(async () => {
      const result = await sendJson<{ report?: { id: string } }>(
        '/api/qms/pfmea',
        'POST',
        {
          process,
          product,
          defects: concerns.map((description) => ({ description })),
        },
        'The PFMEA could not be generated.',
      );
      if (!result.ok || !result.body.report) {
        setError(
          result.ok ? 'The PFMEA could not be generated.' : result.error,
        );
        return;
      }
      setOpen(false);
      router.push(`${pathsConfig.app.pfmea}/${result.body.report.id}`);
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus className="mr-1.5 h-4 w-4" aria-hidden />
          New PFMEA
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New PFMEA</DialogTitle>
          <DialogDescription>
            The local model drafts failure chains from your concerns and the
            procedures you can read. Every row is validated and its Action
            Priority is computed from the AIAG-VDA table, never by the model.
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
          <div className="grid gap-1.5">
            <Label htmlFor="pfmea-process">Process</Label>
            <Input
              id="pfmea-process"
              name="process"
              placeholder="Bracket machining: saw, drill, deburr, inspect"
              required
              disabled={pending}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pfmea-product">Product</Label>
            <Input
              id="pfmea-product"
              name="product"
              placeholder="BR-100 mounting bracket"
              required
              disabled={pending}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pfmea-concerns">
              Failure concerns, one per line
            </Label>
            <Textarea
              id="pfmea-concerns"
              name="concerns"
              rows={4}
              placeholder={
                'Hole position out of tolerance\nBurr on cut edge\nMissing drilled hole'
              }
              required
              disabled={pending}
            />
          </div>
          {error ? (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          ) : null}
          {pending ? (
            <p role="status" className="text-muted-foreground text-sm">
              Drafting rows with the local model, then validating each one. This
              takes a few seconds per concern.
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? 'Generating...' : 'Generate rows'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
