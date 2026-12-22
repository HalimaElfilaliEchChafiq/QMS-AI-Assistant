'use client';

import type { ReactNode } from 'react';

import { Paperclip } from 'lucide-react';

import { cn } from '@kit/ui/utils';

import { formatTime } from '~/components/quality/format';
import { nestItems, parseBlocks } from '~/lib/chat-markdown';
import { citedSources, cleanAnswer, splitCitations } from '~/lib/citations';

import { CitationChip, SourceList } from './citation-card';
import { ConfidenceBadge } from './confidence-badge';
import type { ChatMessage, Source } from './types';

/** Extra indent per nesting level of a list item. */
const NESTED_INDENT_PX = 16;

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
  return parseBlocks(text).map((block, i) => {
    switch (block.kind) {
      case 'gap':
        return <div key={`gap-${i}`} className="h-2" />;
      case 'heading':
        return (
          <h3 key={`h-${i}`} className="mt-2 mb-0.5 text-sm font-semibold">
            {renderInline(block.text, sources, `h${i}`)}
          </h3>
        );
      case 'paragraph':
        return (
          <p key={`p-${i}`} className="py-0.5">
            {renderInline(block.text, sources, `p${i}`)}
          </p>
        );
      case 'code':
        return (
          <pre
            key={`code-${i}`}
            className="bg-surface-sunken my-2 overflow-x-auto rounded-md border p-3 font-mono text-xs leading-relaxed"
          >
            <code>{block.text}</code>
          </pre>
        );
      case 'list': {
        const List = block.ordered ? 'ol' : 'ul';
        return (
          <List
            key={`list-${i}`}
            start={block.ordered && block.start !== 1 ? block.start : undefined}
            className={cn(
              'marker:text-muted-foreground grid gap-1 py-0.5 pl-5',
              block.ordered ? 'list-decimal marker:tabular-nums' : 'list-disc',
            )}
          >
            {nestItems(block.items).map((entry, k) => (
              <li key={k} className="pl-1">
                {renderInline(entry.text, sources, `li${i}-${k}`)}
                {entry.children.length > 0 ? (
                  <ul className="marker:text-muted-foreground mt-1 grid list-disc gap-1 pl-5">
                    {entry.children.map((child, c) => (
                      <li
                        key={c}
                        className="pl-1"
                        style={
                          child.depth > 1
                            ? {
                                marginLeft: `${(child.depth - 1) * NESTED_INDENT_PX}px`,
                              }
                            : undefined
                        }
                      >
                        {renderInline(child.text, sources, `li${i}-${k}-${c}`)}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </List>
        );
      }
    }
  });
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
          {formatTime(msg.createdAt)}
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
            <span className="tabular-nums">{formatTime(msg.createdAt)}</span>
          </div>
        </div>
      ) : null}
    </article>
  );
}
