'use client';

import { type KeyboardEvent, useCallback, useEffect, useRef } from 'react';

import { Send } from 'lucide-react';

import { AudioRecorder } from './audio-recorder';
import type { AttachedFile } from './file-upload-button';
import {
  AttachmentPreview,
  FileUploadButton,
  MAX_ATTACHMENTS,
} from './file-upload-button';

/** Tallest the question box grows before it scrolls. */
const MAX_TEXTAREA_PX = 160;
export { MAX_ATTACHMENTS };

/**
 * The question composer: one bordered unit with the text on top and the tools
 * below. Enter sends, Shift+Enter adds a line; voice input and per-question
 * attachments sit in the toolbar.
 */
export function ChatInput({
  value,
  onChange,
  onSend,
  disabled,
  attachments,
  onFileAttached,
  onRemoveAttachment,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  disabled: boolean;
  /** Phase 6: current file attachments (if any) */
  attachments: AttachedFile[];
  /** Phase 6: callback when a file is attached/updated */
  onFileAttached: (attached: AttachedFile) => void;
  /** Phase 6: callback to remove attachment */
  onRemoveAttachment: (fileName: string) => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-resize the textarea based on content
  const adjustHeight = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    // scrollHeight excludes the border, so the box only scrolls once it reaches its maximum.
    ta.style.height = `${Math.min(ta.scrollHeight, MAX_TEXTAREA_PX)}px`;
    ta.style.overflowY = ta.scrollHeight > MAX_TEXTAREA_PX ? 'auto' : 'hidden';
  }, []);

  useEffect(() => {
    adjustHeight();
  }, [value, adjustHeight]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (canSend) onSend();
    }
  };

  // Read the latest text when the transcript arrives, not the text at the start of the recording.
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  }, [value]);
  const handleTranscribed = useCallback(
    (text: string) => {
      const current = valueRef.current;
      onChange(current ? `${current} ${text}` : text);
    },
    [onChange],
  );

  const extracting = attachments.filter((a) => a.extracting);
  const canSend = Boolean(value.trim()) && !disabled && extracting.length === 0;

  return (
    <div className="bg-surface border-t px-4 pt-3 pb-4">
      <div className="focus-within:border-ring focus-within:ring-ring/30 bg-background mx-auto max-w-3xl rounded-md border focus-within:ring-2">
        {attachments.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
            {attachments.map((att) => (
              <AttachmentPreview
                key={att.name}
                attachment={att}
                onRemove={() => onRemoveAttachment(att.name)}
                extracting={att.extracting}
              />
            ))}
            <span className="text-muted-foreground text-xs">
              {extracting.length > 0
                ? `Reading ${extracting.map((a) => a.name).join(', ')}...`
                : 'Context for this question only; not added to the document base.'}
            </span>
          </div>
        ) : null}

        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask about your QMS documents"
          aria-label="Question"
          rows={1}
          className="block w-full resize-none overflow-hidden bg-transparent px-3 pt-3 pb-1 text-sm outline-none"
        />

        <div className="flex items-center gap-1 px-1.5 pb-1.5">
          <FileUploadButton
            attachments={attachments}
            onFileAttached={onFileAttached}
            disabled={disabled || attachments.length >= MAX_ATTACHMENTS}
          />
          <AudioRecorder
            onTranscribed={handleTranscribed}
            disabled={disabled}
          />
          <span className="text-muted-foreground ml-auto hidden pr-2 text-xs sm:inline">
            <kbd className="font-sans">Enter</kbd> to send,{' '}
            <kbd className="font-sans">Shift+Enter</kbd> for a new line
          </span>
          <button
            type="button"
            onClick={onSend}
            disabled={!canSend}
            title={
              extracting.length > 0
                ? 'Wait until the attached files are read'
                : undefined
            }
            aria-label="Send question"
            className="bg-primary text-primary-foreground focus-visible:ring-ring disabled:bg-muted disabled:text-muted-foreground ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-md hover:opacity-90 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed sm:ml-0"
          >
            <Send className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}
