'use client';

import { useCallback, useRef, useState } from 'react';

import {
  Check,
  FileText,
  Image as ImageIcon,
  Paperclip,
  X,
} from 'lucide-react';

/**
 * -------------------------------------------------------
 * File Upload Button Component
 *
 * Allows temporary file upload (image/scan/PDF/DOCX)
 * directly into the chat for contextual analysis.
 *
 * These files are NOT ingested into the permanent
 * document base — they are ephemeral context enrichment.
 * -------------------------------------------------------
 */

const ACCEPTED_TYPES = [
  '.pdf',
  '.docx',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.tiff',
].join(',');

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.tiff']);

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
/** Files one question can carry. */
export const MAX_ATTACHMENTS = 10;

export interface AttachedFile {
  file: File;
  name: string;
  type: 'image' | 'document';
  previewUrl?: string;
  extractedText?: string;
  extracting: boolean;
  error?: string;
}

export function FileUploadButton({
  onFileAttached,
  attachments,
  disabled,
}: {
  onFileAttached: (attached: AttachedFile) => void;
  attachments: AttachedFile[];
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [extracting, setExtracting] = useState(false);

  const getFileExtension = (name: string) => {
    const idx = name.lastIndexOf('.');
    return idx >= 0 ? name.slice(idx).toLowerCase() : '';
  };

  const handleFileSelect = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files || []);
      if (!files.length) return;

      // Reset the input so re-selecting the same file works
      if (inputRef.current) inputRef.current.value = '';

      // Only process up to what is allowed.
      const allowedCount = Math.max(0, MAX_ATTACHMENTS - attachments.length);
      const filesToProcess = files.slice(0, allowedCount);

      for (const file of filesToProcess) {
        if (file.size > MAX_FILE_SIZE) {
          onFileAttached({
            file,
            name: file.name,
            type: 'document',
            extracting: false,
            error: 'File too large (max 10 MB)',
          });
          continue;
        }

        const ext = getFileExtension(file.name);
        const isImage = IMAGE_EXTENSIONS.has(ext);
        const fileType = isImage ? 'image' : 'document';

        // Create preview URL for images
        const previewUrl = isImage ? URL.createObjectURL(file) : undefined;

        const attached: AttachedFile = {
          file,
          name: file.name,
          type: fileType as 'image' | 'document',
          previewUrl,
          extracting: true,
        };

        onFileAttached(attached);
        setExtracting(true);

        // Extract text via API
        try {
          const formData = new FormData();
          formData.append('file', file);

          const res = await fetch('/api/chat/extract', {
            method: 'POST',
            body: formData,
          });

          const data = await res.json();

          if (res.ok && data.text) {
            onFileAttached({
              ...attached,
              extractedText: data.text,
              extracting: false,
            });
          } else {
            onFileAttached({
              ...attached,
              extracting: false,
              error: data.error || 'Text extraction failed',
            });
          }
        } catch {
          onFileAttached({
            ...attached,
            extracting: false,
            error: 'Network error during extraction',
          });
        }
      }
      setExtracting(false);
    },
    [onFileAttached, attachments.length],
  );

  return (
    <div className="flex items-center">
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_TYPES}
        onChange={handleFileSelect}
        multiple
        className="hidden"
        id="chat-file-upload"
      />

      <div className="flex items-center">
        {attachments.length < 10 && (
          <button
            onClick={() => inputRef.current?.click()}
            disabled={disabled || extracting}
            aria-busy={extracting}
            aria-label="Attach a file"
            type="button"
            className="text-muted-foreground hover:bg-surface-sunken hover:text-foreground focus-visible:ring-ring flex h-9 w-9 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
            title="Attach a file (image, PDF, DOCX) as context for this question only; it is not added to the document base"
          >
            <Paperclip className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}

export function AttachmentPreview({
  attachment,
  onRemove,
  extracting,
}: {
  attachment: AttachedFile;
  onRemove: () => void;
  extracting: boolean;
}) {
  const isImage = attachment.type === 'image';

  return (
    <div className="bg-surface-sunken flex items-center gap-1.5 rounded-md border px-2 py-1">
      {/* Icon or thumbnail */}
      {isImage && attachment.previewUrl ? (
        // A local blob preview: next/image cannot optimise object URLs.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={attachment.previewUrl}
          alt=""
          className="h-6 w-6 rounded-sm object-cover"
        />
      ) : isImage ? (
        <ImageIcon className="text-muted-foreground h-4 w-4" aria-hidden />
      ) : (
        <FileText className="text-muted-foreground h-4 w-4" aria-hidden />
      )}

      {/* File name */}
      <span className="max-w-32 truncate text-xs">{attachment.name}</span>

      {/* Status */}
      {extracting || attachment.extracting ? (
        <span className="text-muted-foreground text-xs">Reading...</span>
      ) : attachment.error ? (
        <span className="text-danger text-xs" title={attachment.error}>
          Not readable
        </span>
      ) : (
        <Check className="text-success h-3 w-3" aria-label="Text extracted" />
      )}

      {/* Remove button */}
      <button
        onClick={onRemove}
        type="button"
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring ml-0.5 rounded-sm p-0.5 focus-visible:ring-2 focus-visible:outline-none"
        aria-label={`Remove ${attachment.name}`}
      >
        <X className="h-3 w-3" aria-hidden />
      </button>
    </div>
  );
}
