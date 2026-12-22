'use client';

import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
} from 'react';

import { Send } from 'lucide-react';

import { AudioRecorder } from './audio-recorder';
import type { AttachedFile } from './file-upload-button';
import { FileUploadButton, AttachmentPreview } from './file-upload-button';

/**
 * -------------------------------------------------------
 * Chat Input Component
 *
 * Features:
 *   - Auto-resize textarea (grows with content, max 120px)
 *   - Enter to send, Shift+Enter for newline
 *   - Disabled state while sending
 *   - [Phase 6] Audio recorder (voice input → transcription)
 *   - [Phase 6] File upload (image/PDF/DOCX → context)
 * -------------------------------------------------------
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
    ta.style.height = `${Math.min(ta.scrollHeight, 120)}px`;
  }, []);

  useEffect(() => {
    adjustHeight();
  }, [value, adjustHeight]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      onSend();
    }
  };

  const handleTranscribed = useCallback(
    (text: string) => {
      onChange(value ? `${value} ${text}` : text);
    },
    [value, onChange],
  );

  return (
    <div className="bg-surface border-t p-4">
      {/* Attachment indicators (above input when files are being extracted) */}
      {attachments.length > 0 && attachments.some(a => a.extracting) && (
        <div className="mx-auto mb-2 max-w-3xl">
          <span className="text-xs text-muted-foreground">
            Extracting text from{' '}
            <span className="font-medium">
              {attachments.filter(a => a.extracting).map(a => a.name).join(', ')}
            </span>…
          </span>
        </div>
      )}

      {/* Render file attachments above the input */}
      {attachments.length > 0 && (
        <div className="mx-auto mb-3 flex max-w-3xl flex-wrap items-center gap-2">
          {attachments.map((att) => (
            <AttachmentPreview
              key={att.name}
              attachment={att}
              onRemove={() => onRemoveAttachment(att.name)}
              extracting={att.extracting}
            />
          ))}
        </div>
      )}

      {/* Ephemeral context notice when files are attached */}
      {attachments.length > 0 && !attachments.some(a => a.extracting) && (
        <div className="mx-auto mb-2 max-w-3xl">
          <span className="text-muted-foreground text-xs">
            {attachments.length === 1 ? 'The attached file is' : `The ${attachments.length} attached files are`} context for this question only; they are not added to the document base.
          </span>
        </div>
      )}

      <div className="mx-auto flex max-w-3xl items-end gap-2">
        {/* File Upload (Phase 6) */}
        <FileUploadButton
          attachments={attachments}
          onFileAttached={onFileAttached}
          disabled={disabled || attachments.length >= 10}
        />

        {/* Text input */}
        <div className="relative flex-1">
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask about your QMS documents"
            aria-label="Question"
            rows={1}
            className="bg-background focus-visible:border-ring focus-visible:ring-ring/30 block max-h-30 w-full resize-none rounded-md border px-3 py-2.5 text-sm outline-none focus-visible:ring-2"
          />
        </div>

        {/* Audio recorder */}
        <AudioRecorder
          onTranscribed={handleTranscribed}
          disabled={disabled}
        />

        {/* Send button */}
        <button
          type="button"
          onClick={onSend}
          disabled={!value.trim() || disabled}
          aria-label="Send question"
          title="Send (Enter)"
          className="bg-primary text-primary-foreground focus-visible:ring-ring flex h-10 w-10 shrink-0 items-center justify-center rounded-md hover:opacity-90 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Send className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}
