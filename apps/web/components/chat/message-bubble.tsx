'use client';

import type { ReactNode } from 'react';

import { Paperclip } from 'lucide-react';

import { formatTime } from '~/components/quality/format';
import { citedSources, cleanAnswer, splitCitations } from '~/lib/citations';

import { CitationChip, SourceList } from './citation-card';
import { ConfidenceBadge } from './confidence-badge';
import type { ChatMessage, Source } from './types';

/**
 * One chat message. Assistant answers render a small Markdown subset (bold,
 * italic, code, links, headings, lists, code blocks) with every `[S1]` label
 * turned into a citation chip whose hover-card shows the retrieved passage.
 */

const INLINE =
  /(\*\*(.+?)\*\*)|(\*(.+?)\*)|(`([^`]+)`)|(\[([^\]]+)\]\((https?:\/\/[^)\s]+)\))/g;

function renderText(text: string, sources: Source[], key: string): ReactNode[] {
  return splitCitations(text, sources.length).map((segment, i) => {
    if (segment.kind === 'text') return segment.text;
    const source = sources[segment.index]!;
    return (
      <CitationChip
        key={`${key}-c${i}`}
        source={source}
        label={source.label ?? segment.label}
      />
    );
  });
}

function renderInline(
  text: string,
  sources: Source[],
  key: string,
): ReactNode[] {
  const parts: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const m of text.matchAll(INLINE)) {
    const start = m.index ?? 0;
    if (start > last)
      parts.push(
        ...renderText(text.slice(last, start), sources, `${key}-t${n}`),
      );
    const k = `${key}-m${n++}`;
    if (m[1])
      parts.push(
        <strong key={k} className="font-semibold">
          {renderText(m[2]!, sources, k)}
        </strong>,
      );
    else if (m[3]) parts.push(<em key={k}>{renderText(m[4]!, sources, k)}</em>);
    else if (m[5])
      parts.push(
        <code
          key={k}
          className="bg-surface-sunken rounded-sm px-1 py-0.5 font-mono text-xs"
        >
          {m[6]}
        </code>,
      );
    else
      parts.push(
        <a
          key={k}
          href={m[9]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary underline underline-offset-2"
        >
          {m[8]}
        </a>,
      );
    last = start + m[0].length;
  }
  if (last < text.length)
    parts.push(...renderText(text.slice(last), sources, `${key}-t${n}`));
  return parts;
}

function renderMarkdown(text: string, sources: Source[]): ReactNode[] {
  const out: ReactNode[] = [];
  const lines = text.split('\n');
  let code: string[] | null = null;
  lines.forEach((line, i) => {
    if (line.trimStart().startsWith('```')) {
      if (code) {
        out.push(
          <pre
            key={`code-${i}`}
            className="bg-surface-sunken my-2 overflow-x-auto rounded-md border p-3 font-mono text-xs leading-relaxed"
          >
            <code>{code.join('\n')}</code>
          </pre>,
        );
        code = null;
      } else code = [];
      return;
    }
    if (code) return void code.push(line);
    if (line.trim() === '')
      return void out.push(<div key={`sp-${i}`} className="h-2" />);
    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    if (heading) {
      return void out.push(
        <p key={`h-${i}`} className="mt-2 mb-0.5 font-semibold">
          {renderInline(heading[2]!, sources, `h${i}`)}
        </p>,
      );
    }
    const bullet = /^(\s*)[-*]\s+(.+)$/.exec(line);
    const numbered = /^(\s*)(\d+)[.)]\s+(.+)$/.exec(line);
    if (bullet || numbered) {
      const indent = Math.floor(((bullet ?? numbered)![1]?.length ?? 0) / 2);
      return void out.push(
        <div
          key={`li-${i}`}
          className="flex gap-2 py-0.5"
          style={{ paddingLeft: `${indent * 16}px` }}
        >
          <span
            className="text-muted-foreground w-4 shrink-0 text-right tabular-nums"
            aria-hidden
          >
            {numbered ? `${numbered[2]}.` : '-'}
          </span>
          <span className="min-w-0 flex-1">
            {renderInline(
              bullet ? bullet[2]! : numbered![3]!,
              sources,
              `li${i}`,
            )}
          </span>
        </div>,
      );
    }
    out.push(
      <p key={`p-${i}`} className="py-0.5">
        {renderInline(line, sources, `p${i}`)}
      </p>,
    );
  });
  if (code)
    out.push(
      <pre
        key="code-open"
        className="bg-surface-sunken my-2 overflow-x-auto rounded-md border p-3 font-mono text-xs"
      >
        {(code as string[]).join('\n')}
      </pre>,
    );
  return out;
}

function timeOf(iso: string): string {
  return formatTime(iso);
}

export function MessageBubble({
  msg,
  streaming = false,
}: {
  msg: ChatMessage;
  streaming?: boolean;
}) {
  if (msg.role === 'user') {
    return (
      <div className="flex flex-col items-end gap-1">
        {msg.attachmentName ? (
          <span className="text-muted-foreground flex items-center gap-1 text-xs">
            <Paperclip className="h-3 w-3" aria-hidden />
            {msg.attachmentName}
          </span>
        ) : null}
        <div className="bg-surface-sunken max-w-[80%] rounded-md border px-3.5 py-2.5 text-sm whitespace-pre-wrap">
          {msg.content}
        </div>
        <span className="text-muted-foreground text-xs tabular-nums">
          {timeOf(msg.createdAt)}
        </span>
      </div>
    );
  }

  const sources = msg.sources ?? [];
  const answer = cleanAnswer(msg.content);
  const cited = citedSources(answer, sources.length);
  return (
    <article className="flex flex-col gap-2" aria-busy={streaming || undefined}>
      <div className="text-sm leading-relaxed">
        {renderMarkdown(answer, sources)}
      </div>
      {!streaming ? (
        <div className="flex flex-col gap-2 border-t pt-2">
          <SourceList sources={sources} cited={cited} />
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <ConfidenceBadge level={msg.confidenceLevel} />
            {sources.length > 0 ? (
              <span className="tabular-nums">
                {cited.length} of {sources.length} retrieved passages cited
              </span>
            ) : null}
            <span className="tabular-nums">{timeOf(msg.createdAt)}</span>
          </div>
        </div>
      ) : null}
    </article>
  );
}
