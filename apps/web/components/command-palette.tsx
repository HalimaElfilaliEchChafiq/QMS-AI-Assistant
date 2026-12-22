'use client';

import { useCallback, useEffect, useState } from 'react';

import { useRouter } from 'next/navigation';

import { FileText, GitBranch, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useSupabase } from '@kit/supabase/hooks/use-supabase';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@kit/ui/command';
import { Dialog, DialogContent, DialogTitle } from '@kit/ui/dialog';

import { navigationFor } from '~/config/navigation.config';
import pathsConfig from '~/config/paths.config';
import type { Database } from '~/lib/database.types';
import { paletteMatch } from '~/lib/palette-filter';
import { confirmLeave } from '~/lib/unsaved-changes';

/** Most recent records of each kind the palette lists. */
const RECORD_LIMIT = 200;

interface RecordLink {
  id: string;
  label: string;
  detail: string;
  href: string;
}

interface PageLink {
  label: string;
  path: string;
  Icon?: React.ReactNode;
}

/** Every page of the sidebar, in sidebar order (all top-level entries are groups). */
function pagesFor(isAdmin: boolean): PageLink[] {
  return navigationFor(isAdmin).routes.flatMap((item): PageLink[] =>
    'children' in item ? item.children : [],
  );
}

function isPaletteShortcut(event: KeyboardEvent): boolean {
  return (
    event.key.toLowerCase() === 'k' &&
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey
  );
}

/**
 * Jump to any page, PFMEA or 8D report from the keyboard (Ctrl+K, or Cmd+K on
 * a Mac). Records are read with the user's own session, so row-level
 * security decides what appears.
 */
export function CommandPalette({ isAdmin }: { isAdmin: boolean }) {
  const router = useRouter();
  const client = useSupabase<Database>();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [records, setRecords] = useState<{
    pfmea: RecordLink[];
    eightD: RecordLink[];
  } | null>(null);
  const [recordsFailed, setRecordsFailed] = useState(false);
  const [shortcut, setShortcut] = useState('Ctrl K');

  useEffect(() => {
    // The label is decided after hydration so server and client render the same text.
    if (/Mac|iPhone|iPad/.test(navigator.platform)) setShortcut('Cmd K');
    const onKey = (event: KeyboardEvent) => {
      if (!isPaletteShortcut(event)) return;
      event.preventDefault();
      setOpen((value) => !value);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Records are read each time the palette opens, so a report created since the last open is listed.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setRecordsFailed(false);
    void Promise.all([
      client
        .from('pfmea_reports')
        .select('id, process, product')
        .order('created_at', { ascending: false })
        .limit(RECORD_LIMIT),
      client
        .from('eight_d_reports')
        .select('id, reference, title')
        .order('received_on', { ascending: false })
        .limit(RECORD_LIMIT),
    ]).then(
      ([pfmea, eightD]) => {
        if (cancelled) return;
        setRecordsFailed(Boolean(pfmea.error || eightD.error));
        setRecords({
          pfmea: (pfmea.data ?? []).map((r) => ({
            id: r.id,
            label: r.process,
            detail: r.product,
            href: `${pathsConfig.app.pfmea}/${r.id}`,
          })),
          eightD: (eightD.data ?? []).map((r) => ({
            id: r.id,
            label: r.reference,
            detail: r.title,
            href: `${pathsConfig.app.eightD}/${r.id}`,
          })),
        });
      },
      () => {
        if (!cancelled) setRecordsFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, client]);

  const go = useCallback(
    (href: string) => {
      setOpen(false);
      if (confirmLeave()) router.push(href);
    },
    [router],
  );

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-keyshortcuts="Control+K Meta+K"
        className="text-muted-foreground hover:text-foreground hover:bg-sidebar-accent focus-visible:ring-ring flex h-8 w-full items-center gap-2 rounded-md border px-2 text-sm group-data-[minimized=true]/sidebar-wrapper:justify-center group-data-[minimized=true]/sidebar-wrapper:border-0 focus-visible:ring-2 focus-visible:outline-hidden"
      >
        <Search className="h-4 w-4 shrink-0" aria-hidden />
        <span className="flex-1 text-left group-data-[minimized=true]/sidebar-wrapper:sr-only">
          Go to
        </span>
        <kbd className="bg-muted rounded-sm px-1.5 font-sans text-xs group-data-[minimized=true]/sidebar-wrapper:hidden">
          {shortcut}
        </kbd>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="top-[20%] translate-y-0 overflow-hidden p-0 sm:max-w-xl">
          <DialogTitle className="sr-only">Go to a page or record</DialogTitle>
          <Command
            filter={paletteMatch}
            className="[&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium"
          >
            <CommandInput placeholder="Search pages, PFMEAs and 8D reports" />
            <CommandList className="max-h-96">
              <CommandEmpty>Nothing matches.</CommandEmpty>
              {recordsFailed ? (
                <p
                  role="status"
                  className="text-muted-foreground px-3 py-2 text-xs"
                >
                  PFMEAs and 8D reports could not be loaded. Close and reopen
                  the palette to try again.
                </p>
              ) : null}
              <CommandGroup heading="Pages">
                {pagesFor(isAdmin).map((page) => {
                  const label = t(page.label, { defaultValue: page.label });
                  return (
                    <CommandItem
                      key={page.path}
                      value={label}
                      onSelect={() => go(page.path)}
                      className="gap-2"
                    >
                      {page.Icon}
                      {label}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
              {records?.pfmea.length ? (
                <CommandGroup heading="PFMEA">
                  {records.pfmea.map((r) => (
                    <CommandItem
                      key={r.id}
                      // The id keeps the value unique when two PFMEAs share a process and product.
                      value={`PFMEA ${r.label} ${r.detail} ${r.id}`}
                      onSelect={() => go(r.href)}
                      className="gap-2"
                    >
                      <FileText className="h-4 w-4" aria-hidden />
                      <span>{r.label}</span>
                      <span className="text-muted-foreground truncate text-xs">
                        {r.detail}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null}
              {records?.eightD.length ? (
                <CommandGroup heading="8D reports">
                  {records.eightD.map((r) => (
                    <CommandItem
                      key={r.id}
                      value={`8D ${r.label} ${r.detail} ${r.id}`}
                      onSelect={() => go(r.href)}
                      className="gap-2"
                    >
                      <GitBranch className="h-4 w-4" aria-hidden />
                      <span className="tabular-nums">{r.label}</span>
                      <span className="text-muted-foreground truncate text-xs">
                        {r.detail}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null}
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>
    </>
  );
}
