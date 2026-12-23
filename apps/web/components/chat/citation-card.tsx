'use client';

import { useEffect, useRef, useState } from 'react';

import { FileText } from 'lucide-react';

import { Popover, PopoverContent, PopoverTrigger } from '@kit/ui/popover';
import { cn } from '@kit/ui/utils';

import { todayIso } from '~/components/quality/format';
import { reviewDaysOverdue } from '~/lib/cockpit';

import type { Source } from './types';

/** Delay before a hover-card closes, so the pointer can travel from the chip into the card. */
const CLOSE_DELAY_MS = 150;

/**
 * "section 4.5 Gauge R&R": the numbered section of the company document the
 * passage comes from. Standards are only referenced by clause number inside
 * the documents, never quoted, so every citation points at a section.
 */
export function sectionLine(source: Source): string | null {
  if (!source.clause) return null;
  return `section ${source.clause}${source.clauseTitle ? ` ${source.clauseTitle}` : ''}`;
}

function clauseLine(source: Source): string | null {
  const line = sectionLine(source);
  return line ? line.charAt(0).toUpperCase() + line.slice(1) : null;
}

/** The passage behind a citation: document, clause, version, clearance and the exact retrieved text. */
export function CitationDetails({
  source,
  label,
}: {
  source: Source;
  label: string;
}) {
  const clause = clauseLine(source);
  return (
    <div className="flex flex-col">
      <div className="flex items-start gap-2 border-b px-3 py-2.5">
        <span className="bg-surface-sunken text-muted-foreground mt-0.5 rounded-sm px-1 text-xs tabular-nums">
          {label}
        </span>
        <div className="min-w-0">
          <p className="text-sm leading-snug font-medium">
            {source.documentTitle}
          </p>
          <p className="text-muted-foreground mt-0.5 text-xs">
            {[
              clause,
              source.version ? `Version ${source.version}` : null,
              `${source.criticality} criticality`,
            ]
              .filter(Boolean)
              .join(' / ')}
          </p>
        </div>
      </div>
      <blockquote className="max-h-60 overflow-y-auto px-3 py-2.5 text-xs leading-relaxed whitespace-pre-wrap">
        {source.excerpt}
      </blockquote>
    </div>
  );
}

/**
 * An inline `[S1]` citation. Hover or focus opens a card with the exact
 * passage; click or Enter pins it open for reading and selecting text.
 */
export function CitationChip({
  source,
  label,
}: {
  source: Source;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelClose = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const show = () => {
    cancelClose();
    setOpen(true);
  };
  const hide = () => {
    if (pinned.current) return;
    // One pending close at a time: pointer-leave followed by blur must not leave a second timer behind.
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
  };
  useEffect(() => cancelClose, []);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (!next) pinned.current = false;
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          onPointerEnter={show}
          onPointerLeave={hide}
          onFocus={show}
          onBlur={hide}
          onClick={(e) => {
            e.preventDefault();
            pinned.current = !pinned.current;
            setOpen(pinned.current || !open);
          }}
          aria-label={`Source ${label}: ${source.documentTitle}${source.clause ? `, clause ${source.clause}` : ''}`}
          className={cn(
            'border-border bg-surface-sunken text-foreground/80 ml-0.5 inline-flex h-5 items-center justify-center rounded-sm border px-1 align-baseline text-xs leading-none font-medium tabular-nums',
            'hover:border-primary hover:text-primary focus-visible:border-primary focus-visible:text-primary focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
            open && 'border-primary text-primary',
          )}
        >
          {label}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        className="w-96 p-0"
        onPointerEnter={show}
        onPointerLeave={hide}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <CitationDetails source={source} label={label} />
      </PopoverContent>
    </Popover>
  );
}

/** A muted note on a cited document that is overdue for its periodic review. */
function ReviewOverdue({ reviewDue }: { reviewDue?: string | null }) {
  const late = reviewDaysOverdue(reviewDue, todayIso());
  if (late === null) return null;
  return (
    <span className="font-normal">
      <span className="text-muted-foreground"> &middot; </span>
      <span className="text-danger">review {late} d overdue</span>
    </span>
  );
}

/** Compact list of the passages an answer cites, in source order, each with the same hover-card as the inline chips. */
export function SourceList({
  sources,
  cited,
}: {
  sources: Source[];
  cited: number[];
}) {
  if (cited.length === 0) return null;
  // One line per document, its cited sections after it in source order.
  const byDocument = new Map<string, number[]>();
  for (const index of [...cited].sort((x, y) => x - y)) {
    const title = sources[index]!.documentTitle;
    byDocument.set(title, [...(byDocument.get(title) ?? []), index]);
  }
  return (
    <ul className="flex flex-col gap-1.5" aria-label="Cited sources">
      {[...byDocument].map(([title, indexes]) => (
        <li key={title} className="flex min-w-0 items-start gap-2 text-xs">
          <FileText
            className="text-muted-foreground mt-0.5 h-3.5 w-3.5 shrink-0"
            aria-hidden
          />
          <span className="grid min-w-0 gap-1">
            <span className="font-medium">
              {title}
              <ReviewOverdue reviewDue={sources[indexes[0]!]!.reviewDue} />
            </span>
            {indexes.map((index) => {
              const source = sources[index]!;
              const label = source.label ?? `S${index + 1}`;
              return (
                <span key={label} className="flex min-w-0 items-center gap-2">
                  <CitationChip source={source} label={label} />
                  <span className="text-muted-foreground truncate">
                    {source.clause ? sectionLine(source) : 'Passage'}
                  </span>
                </span>
              );
            })}
          </span>
        </li>
      ))}
    </ul>
  );
}
