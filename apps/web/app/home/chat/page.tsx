'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { PanelLeft } from 'lucide-react';

import { readChatStream } from '@kit/llm/chat-stream';
import { Skeleton } from '@kit/ui/skeleton';

import { ChatEmptyState } from '~/components/chat/chat-empty-state';
import { ChatInput, MAX_ATTACHMENTS } from '~/components/chat/chat-input';
import { ChatSidebar } from '~/components/chat/chat-sidebar';
import type { AttachedFile } from '~/components/chat/file-upload-button';
import { MessageBubble } from '~/components/chat/message-bubble';
import type { ChatMessage, ChatSession, Source } from '~/components/chat/types';

/**
 * Ask the QMS: conversations, streamed grounded answers with citation
 * hover-cards, voice input and per-question file attachments.
 */

const MESSAGE_SKELETONS = 3;

export default function ChatPage() {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [sending, setSending] = useState(false);
  /** Id of the answer being streamed; its bubble replaces the progress line and hides its footer until done. */
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [attachments, setAttachments] = useState<AttachedFile[]>([]);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  // Bumped whenever the shown conversation changes; late responses for an older view are dropped.
  const viewRef = useRef(0);
  // Files removed while still being read: their late "read" update must not attach them again.
  const removedRef = useRef(new Set<string>());

  const fetchSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const res = await fetch('/api/chat/sessions');
      const data = await res.json();
      if (res.ok) setSessions(data.sessions || []);
    } catch {
      // The list stays as it was; the next send or reload fetches it again.
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    fetchSessions();
  }, [fetchSessions]);

  const loadSession = useCallback(async (sessionId: string) => {
    const view = ++viewRef.current;
    setActiveSessionId(sessionId);
    setLoadingMessages(true);
    try {
      const res = await fetch(`/api/chat/sessions/${sessionId}`);
      const data = await res.json();
      if (viewRef.current !== view) return;
      if (res.ok) {
        setMessages(
          (data.messages || []).map((m: Record<string, unknown>) => ({
            id: m.id as string,
            role: m.role as 'user' | 'assistant',
            content: m.content as string,
            sources: (m.sources as Source[]) || [],
            confidenceLevel: m.confidence_level as string | null,
            createdAt: m.created_at as string,
          })),
        );
      }
    } catch {
      if (viewRef.current === view) setMessages([]);
    } finally {
      if (viewRef.current === view) setLoadingMessages(false);
    }
  }, []);

  const handleNewSession = useCallback(() => {
    viewRef.current++;
    setLoadingMessages(false);
    setActiveSessionId(null);
    setMessages([]);
    setInputValue('');
    setAttachments([]);
  }, []);

  const handleDeleteSession = useCallback(
    async (sessionId: string) => {
      await fetch(`/api/chat/sessions/${sessionId}`, { method: 'DELETE' });
      if (activeSessionId === sessionId) handleNewSession();
      fetchSessions();
    },
    [activeSessionId, handleNewSession, fetchSessions],
  );

  const handleFileAttached = useCallback((attached: AttachedFile) => {
    if (attached.extracting) removedRef.current.delete(attached.name);
    else if (removedRef.current.has(attached.name)) return;
    setAttachments((prev) => {
      // An update for a file already in the list (its text was read) always lands; a new file only below the limit.
      if (prev.some((f) => f.name === attached.name))
        return prev.map((f) => (f.name === attached.name ? attached : f));
      if (prev.length >= MAX_ATTACHMENTS) return prev;
      return [...prev, attached];
    });
  }, []);

  const handleRemoveAttachment = useCallback((fileName: string) => {
    removedRef.current.add(fileName);
    setAttachments((prev) => {
      const removed = prev.find((f) => f.name === fileName);
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      return prev.filter((f) => f.name !== fileName);
    });
  }, []);

  const appendError = useCallback((content: string) => {
    setMessages((prev) => [
      ...prev,
      {
        id: `err-${Date.now()}`,
        role: 'assistant',
        content,
        sources: [],
        confidenceLevel: null,
        createdAt: new Date().toISOString(),
      },
    ]);
  }, []);

  const handleSend = useCallback(async () => {
    const text = inputValue.trim();
    // A file still being read would be sent without its text: wait for it.
    if (!text || sending || attachments.some((a) => a.extracting)) return;
    const view = viewRef.current;
    const sessionAtSend = activeSessionId;
    const shown = () => viewRef.current === view;

    setSending(true);
    setInputValue('');
    const currentAttachments = [...attachments];
    setAttachments([]);

    setMessages((prev) => [
      ...prev,
      {
        id: `temp-${Date.now()}`,
        role: 'user',
        content: text,
        sources: [],
        confidenceLevel: null,
        createdAt: new Date().toISOString(),
        attachmentName:
          currentAttachments.length > 0
            ? currentAttachments.map((a) => a.name).join(', ')
            : undefined,
      },
    ]);

    const readable = currentAttachments.filter((a) => a.extractedText);
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stream: true,
          message: text,
          sessionId: activeSessionId,
          ...(readable.length > 0
            ? {
                attachmentContext: readable
                  .map((a) => `[Document: ${a.name}]\n${a.extractedText}`)
                  .join('\n\n'),
                attachmentName: currentAttachments
                  .map((a) => a.name)
                  .join(', '),
              }
            : {}),
        }),
      });

      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (shown())
          appendError(
            `The question could not be answered: ${data.error || `HTTP ${res.status}`}. Try again.`,
          );
        return;
      }

      // Streamed answer (protocol: @kit/llm/chat-stream).
      const assistantId = `resp-${Date.now()}`;
      // The stream is read to the end so the server saves the answer, but once
      // the user opens another conversation its events no longer touch the view.
      for await (const e of readChatStream(res.body)) {
        if (e.event === 'meta' && !sessionAtSend && e.data.sessionId) {
          if (shown()) setActiveSessionId(e.data.sessionId);
          fetchSessions();
        }
        if (!shown()) continue;
        if (e.event === 'meta') {
          setStreamingId(assistantId);
          setMessages((prev) => [
            ...prev,
            {
              id: assistantId,
              role: 'assistant',
              content: '',
              sources: (e.data.sources as Source[]) || [],
              confidenceLevel: e.data.confidenceLevel,
              createdAt: new Date().toISOString(),
            },
          ]);
        } else if (e.event === 'delta') {
          const { text: fragment } = e.data;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, content: m.content + fragment }
                : m,
            ),
          );
        } else if (e.event === 'done') {
          const { id, createdAt } = e.data;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, id: id ?? m.id, createdAt: createdAt ?? m.createdAt }
                : m,
            ),
          );
        } else {
          appendError(e.data.message);
        }
      }
    } catch {
      if (shown())
        appendError('Network error. Check your connection and try again.');
    } finally {
      setSending(false);
      setStreamingId(null);
      currentAttachments.forEach((att) => {
        if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
      });
    }
  }, [
    inputValue,
    sending,
    activeSessionId,
    fetchSessions,
    attachments,
    appendError,
  ]);

  useEffect(() => {
    const reduce = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;
    messagesEndRef.current?.scrollIntoView({
      behavior: reduce ? 'auto' : 'smooth',
      block: 'end',
    });
  }, [messages]);

  // The header names the page, not the thread: a thread's title is its first
  // question, which the conversation already shows right below.
  const questions = messages.filter((m) => m.role === 'user').length;
  const threadNote = !activeSessionId
    ? 'New conversation'
    : loadingMessages
      ? ''
      : `${questions} ${questions === 1 ? 'question' : 'questions'}`;

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-1">
      {sidebarOpen ? (
        <ChatSidebar
          sessions={sessions}
          activeSessionId={activeSessionId}
          loading={loadingSessions}
          onSelectSession={loadSession}
          onNewSession={handleNewSession}
          onDeleteSession={handleDeleteSession}
        />
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 items-center gap-2 border-b px-3">
          <button
            type="button"
            onClick={() => setSidebarOpen(!sidebarOpen)}
            aria-label={
              sidebarOpen ? 'Hide conversations' : 'Show conversations'
            }
            aria-expanded={sidebarOpen}
            className="text-muted-foreground hover:bg-surface-sunken hover:text-foreground focus-visible:ring-ring flex h-7 w-7 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-none"
          >
            <PanelLeft className="h-4 w-4" aria-hidden />
          </button>
          <h1 className="text-sm font-semibold">Ask the QMS</h1>
          <span className="text-muted-foreground truncate text-sm">
            {threadNote}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-6">
          {loadingMessages ? (
            <div
              className="mx-auto flex max-w-4xl flex-col gap-6"
              aria-label="Loading conversation"
            >
              {Array.from({ length: MESSAGE_SKELETONS }, (_, i) => (
                <div key={i} className="flex flex-col gap-2">
                  <Skeleton className="ml-auto h-9 w-2/5" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-4/5" />
                </div>
              ))}
            </div>
          ) : messages.length === 0 ? (
            <ChatEmptyState onSuggestionClick={setInputValue} />
          ) : (
            <div className="mx-auto flex max-w-4xl flex-col gap-6">
              {messages.map((msg) => (
                <MessageBubble
                  key={msg.id}
                  msg={msg}
                  streaming={msg.id === streamingId}
                />
              ))}
              {sending && !streamingId ? (
                <p
                  role="status"
                  className="text-muted-foreground flex items-center gap-2 text-sm"
                >
                  <span
                    className="bg-primary h-1.5 w-1.5 animate-pulse rounded-full motion-reduce:animate-none"
                    aria-hidden
                  />
                  Searching the documents you can read
                </p>
              ) : null}
              <div ref={messagesEndRef} />
            </div>
          )}
        </div>

        <ChatInput
          value={inputValue}
          onChange={setInputValue}
          onSend={handleSend}
          disabled={sending}
          attachments={attachments}
          onFileAttached={handleFileAttached}
          onRemoveAttachment={handleRemoveAttachment}
        />
      </div>
    </div>
  );
}
