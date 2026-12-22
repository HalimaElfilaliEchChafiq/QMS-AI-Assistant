'use client';

import { Plus, Trash2 } from 'lucide-react';

import { Skeleton } from '@kit/ui/skeleton';
import { cn } from '@kit/ui/utils';

import { formatDate } from '~/components/quality/format';

import type { ChatSession } from './types';

const SKELETON_ROWS = 5;

export function ChatSidebar({
  sessions,
  activeSessionId,
  loading,
  onSelectSession,
  onNewSession,
  onDeleteSession,
}: {
  sessions: ChatSession[];
  activeSessionId: string | null;
  loading: boolean;
  onSelectSession: (id: string) => void;
  onNewSession: () => void;
  onDeleteSession: (id: string) => void;
}) {
  return (
    <nav
      aria-label="Conversations"
      className="bg-surface flex w-64 shrink-0 flex-col border-r"
    >
      <div className="flex h-12 items-center justify-between border-b px-3">
        <h2 className="text-sm font-semibold">Conversations</h2>
        <button
          type="button"
          onClick={onNewSession}
          className="text-muted-foreground hover:bg-surface-sunken hover:text-foreground focus-visible:ring-ring flex h-7 w-7 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-none"
          aria-label="New conversation"
          title="New conversation"
        >
          <Plus className="h-4 w-4" aria-hidden />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        {loading ? (
          <div
            className="flex flex-col gap-2 p-1"
            aria-label="Loading conversations"
          >
            {Array.from({ length: SKELETON_ROWS }, (_, i) => (
              <Skeleton key={i} className="h-9 w-full" />
            ))}
          </div>
        ) : sessions.length === 0 ? (
          <p className="text-muted-foreground px-2 py-6 text-xs">
            No conversation yet. Ask a question to start one.
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {sessions.map((session) => {
              const active = activeSessionId === session.id;
              return (
                <li
                  key={session.id}
                  className={cn(
                    'group flex items-center rounded-md',
                    active ? 'bg-surface-sunken' : 'hover:bg-surface-sunken',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelectSession(session.id)}
                    aria-current={active ? 'page' : undefined}
                    className="focus-visible:ring-ring flex min-w-0 flex-1 flex-col items-start rounded-md px-2.5 py-2 text-left focus-visible:ring-2 focus-visible:outline-none"
                  >
                    <span
                      className={cn(
                        'line-clamp-2 w-full text-sm break-words',
                        active
                          ? 'font-medium'
                          : 'text-muted-foreground group-hover:text-foreground',
                      )}
                    >
                      {session.title}
                    </span>
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {formatDate(
                        (session.updated_at || session.created_at).slice(0, 10),
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        window.confirm(
                          `Delete the conversation "${session.title}"? This cannot be undone.`,
                        )
                      )
                        onDeleteSession(session.id);
                    }}
                    aria-label={`Delete conversation ${session.title}`}
                    className="text-muted-foreground hover:text-danger focus-visible:text-danger mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none pointer-coarse:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </nav>
  );
}
