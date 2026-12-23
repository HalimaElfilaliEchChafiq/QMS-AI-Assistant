'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useTransition,
} from 'react';

import { AlertTriangle, Link2, SlidersHorizontal } from 'lucide-react';

import { Button } from '@kit/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@kit/ui/dialog';
import { PageBody, PageHeader } from '@kit/ui/page';
import { Skeleton } from '@kit/ui/skeleton';
import { cn } from '@kit/ui/utils';

import {
  FilterBar,
  FilterSummary,
  SearchField,
} from '~/components/quality/filter-bar';
import { formatDateTime } from '~/components/quality/format';
import { LevelPill } from '~/components/quality/pills';
import { Segmented } from '~/components/quality/segmented';
import {
  DataTable,
  HeadRow,
  SortTh,
  SpanRow,
  Td,
  Th,
  Tr,
  nextSort,
} from '~/components/quality/table';
import pathsConfig from '~/config/paths.config';

type AppRole = 'admin' | 'user';
type Clearance = 'low' | 'medium' | 'high';

interface UserAccount {
  id: string;
  name: string;
  email: string | null;
  role: AppRole;
  criticality_level: Clearance;
  last_active_at: string | null;
}

/** How long "Link copied" stays on the header button. */
const COPIED_NOTICE_MS = 2000;

const CLEARANCES: { value: Clearance; label: string; reads: string }[] = [
  { value: 'low', label: 'Low', reads: 'Low-criticality documents only' },
  { value: 'medium', label: 'Medium', reads: 'Low and medium documents' },
  {
    value: 'high',
    label: 'High',
    reads: 'Every document, including high criticality',
  },
];

const RANK: Record<Clearance, number> = { low: 0, medium: 1, high: 2 };
const CLEARANCE_LABEL: Record<Clearance, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

type SortKey = 'name' | 'role' | 'clearance';

function ChangeClearanceDialog({
  target,
  isSelf,
  onClose,
  onSaved,
}: {
  target: UserAccount;
  isSelf: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState<Clearance>(target.criticality_level);
  const [confirmed, setConfirmed] = useState(false);

  function submit() {
    if (isSelf && !confirmed)
      return setError('Confirm that you want to change your own clearance.');
    setError(null);
    startTransition(async () => {
      try {
        const res = await fetch(`/api/admin/users/${target.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ criticality_level: level }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok)
          return setError(data.error ?? 'The clearance could not be changed.');
        onSaved();
      } catch {
        setError('The server could not be reached. Try again.');
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Change clearance</DialogTitle>
          <DialogDescription>
            {target.name}
            {target.email ? (
              <span className="block text-xs">{target.email}</span>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        {isSelf || target.role === 'admin' ? (
          <p className="border-warning/40 bg-warning-subtle text-warning flex items-start gap-2 rounded-md border px-3 py-2 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {isSelf
              ? 'This is your own account.'
              : 'This is another administrator.'}{' '}
            The change is recorded in the audit trail.
          </p>
        ) : null}

        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Clearance</legend>
          {CLEARANCES.map((c) => (
            <label
              key={c.value}
              className="has-[:checked]:border-primary has-[:focus-visible]:ring-ring flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2 has-[:focus-visible]:ring-1"
            >
              <input
                type="radio"
                name="clearance"
                value={c.value}
                checked={level === c.value}
                onChange={() => setLevel(c.value)}
                className="accent-primary mt-1"
              />
              <span className="grid gap-0.5">
                <span className="text-sm font-medium">{c.label}</span>
                <span className="text-muted-foreground text-xs">{c.reads}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {isSelf ? (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="accent-primary"
            />
            I want to change my own clearance
          </label>
        ) : null}

        {error ? (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={submit}
            disabled={pending || level === target.criticality_level}
          >
            {pending ? 'Saving...' : 'Apply'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [level, setLevel] = useState<Clearance | 'all'>('all');
  const [sort, setSort] = useState<{
    key: SortKey;
    direction: 'asc' | 'desc';
  } | null>({ key: 'name', direction: 'asc' });
  const [editing, setEditing] = useState<UserAccount | null>(null);
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), COPIED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const copySignUpLink = async () => {
    try {
      await navigator.clipboard.writeText(
        new URL(pathsConfig.auth.signUp, window.location.origin).toString(),
      );
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
  };

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/admin/users');
      const data = (await res.json().catch(() => ({}))) as {
        users?: UserAccount[];
        currentUserId?: string;
        error?: string;
      };
      if (!res.ok)
        return setLoadError(data.error ?? 'Users could not be loaded.');
      setUsers(data.users ?? []);
      setCurrentUserId(data.currentUserId ?? null);
    } catch {
      setLoadError('The server could not be reached.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = users.filter(
      (u) =>
        (level === 'all' || u.criticality_level === level) &&
        (!q ||
          u.name.toLowerCase().includes(q) ||
          (u.email ?? '').toLowerCase().includes(q)),
    );
    if (!sort) return filtered;
    const factor = sort.direction === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) =>
      sort.key === 'name'
        ? factor * a.name.localeCompare(b.name)
        : sort.key === 'role'
          ? factor * a.role.localeCompare(b.role) ||
            a.name.localeCompare(b.name)
          : factor * (RANK[a.criticality_level] - RANK[b.criticality_level]) ||
            a.name.localeCompare(b.name),
    );
  }, [users, query, level, sort]);

  const clearanceCount = (value: Clearance) =>
    users.filter((u) => u.criticality_level === value).length;
  const admins = users.filter((u) => u.role === 'admin').length;
  const summary = `${rows.length} of ${users.length} people · ${admins} admin${admins === 1 ? '' : 's'}`;

  const directionOf = (key: SortKey) =>
    sort?.key === key ? sort.direction : null;

  return (
    <>
      <PageHeader
        title="Users"
        description="Roles and the document criticality each person is cleared to read."
      >
        <Button size="sm" onClick={() => void copySignUpLink()}>
          <Link2 className="mr-1.5 h-4 w-4" aria-hidden />
          <span aria-live="polite">
            {copied === 'yes'
              ? 'Link copied'
              : copied === 'failed'
                ? 'Copy failed'
                : 'Copy sign-up link'}
          </span>
        </Button>
      </PageHeader>
      <PageBody>
        <div className="flex flex-col gap-3 pb-8">
          <FilterBar>
            <SearchField
              label="Search users"
              placeholder="Search by name or email"
              value={query}
              onChange={setQuery}
            />
            <Segmented
              label="Clearance"
              value={level}
              onChange={setLevel}
              options={(['all', 'high', 'medium', 'low'] as const).map(
                (value) => ({
                  value,
                  label:
                    value === 'all'
                      ? `All ${users.length}`
                      : `${CLEARANCE_LABEL[value]} ${clearanceCount(value)}`,
                }),
              )}
            />
            <FilterSummary>{loading ? ' ' : summary}</FilterSummary>
          </FilterBar>

          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
            <section
              className="bg-surface rounded-md border"
              aria-label="Users"
            >
              <DataTable className="table-fixed">
                <colgroup>
                  <col className="w-56" />
                  <col />
                  <col className="w-24" />
                  <col className="w-32" />
                  <col className="w-36" />
                  <col className="w-44" />
                </colgroup>
                <HeadRow>
                  <SortTh
                    label="Name"
                    direction={directionOf('name')}
                    onSort={() => setSort((s) => nextSort(s, 'name'))}
                  />
                  <Th>Email</Th>
                  <SortTh
                    label="Role"
                    direction={directionOf('role')}
                    onSort={() => setSort((s) => nextSort(s, 'role'))}
                  />
                  <SortTh
                    label="Clearance"
                    direction={directionOf('clearance')}
                    onSort={() => setSort((s) => nextSort(s, 'clearance'))}
                  />
                  <Th>Last active</Th>
                  <Th align="right">
                    <span className="sr-only">Actions</span>
                  </Th>
                </HeadRow>
                <tbody>
                  {loading ? (
                    <SpanRow colSpan={6}>
                      <div
                        className="grid gap-2"
                        role="status"
                        aria-busy="true"
                        aria-label="Loading users"
                      >
                        {[0, 1, 2, 3].map((i) => (
                          <Skeleton key={i} className="h-6 w-full" />
                        ))}
                      </div>
                    </SpanRow>
                  ) : loadError ? (
                    <SpanRow colSpan={6}>
                      <div
                        role="alert"
                        className="flex items-center justify-between gap-3 text-sm"
                      >
                        <span className="text-danger">{loadError}</span>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void fetchUsers()}
                        >
                          Retry
                        </Button>
                      </div>
                    </SpanRow>
                  ) : rows.length === 0 ? (
                    <SpanRow colSpan={6}>
                      <p className="text-muted-foreground py-6 text-center text-sm">
                        {query.trim() ? (
                          <>No user matches &ldquo;{query}&rdquo;.</>
                        ) : (
                          'No user has this clearance.'
                        )}
                      </p>
                    </SpanRow>
                  ) : (
                    rows.map((user) => (
                      <Tr key={user.id} className="group/row">
                        <Td className="font-medium">
                          {user.name}
                          {user.id === currentUserId ? (
                            <span className="text-muted-foreground ml-2 text-xs font-normal">
                              (you)
                            </span>
                          ) : null}
                        </Td>
                        <Td className="text-muted-foreground">
                          <span
                            className="block truncate"
                            title={user.email ?? undefined}
                          >
                            {user.email ?? 'No email'}
                          </span>
                        </Td>
                        <Td>{user.role === 'admin' ? 'Admin' : 'User'}</Td>
                        <Td>
                          <LevelPill level={user.criticality_level} />
                        </Td>
                        <Td
                          className={cn(
                            'whitespace-nowrap tabular-nums',
                            !user.last_active_at && 'text-muted-foreground',
                          )}
                        >
                          {user.last_active_at
                            ? formatDateTime(user.last_active_at)
                            : 'Never'}
                        </Td>
                        <Td align="right">
                          {/* Always visible, so the control is found; an icon, so
                              eight identical labels do not read as data. */}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-muted-foreground hover:text-foreground h-7 w-7 p-0"
                            aria-label={`Change clearance of ${user.name}`}
                            title="Change clearance"
                            onClick={() => setEditing(user)}
                          >
                            <SlidersHorizontal
                              className="h-4 w-4"
                              aria-hidden
                            />
                          </Button>
                        </Td>
                      </Tr>
                    ))
                  )}
                </tbody>
              </DataTable>
            </section>

            <aside
              className="bg-surface grid gap-3 rounded-md border p-4 text-sm"
              aria-labelledby="clearance-guide"
            >
              <h2 id="clearance-guide" className="font-semibold">
                What each clearance reads
              </h2>
              <dl className="grid gap-2">
                {CLEARANCES.slice()
                  .reverse()
                  .map((c) => (
                    <div
                      key={c.value}
                      className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2"
                    >
                      <dt>
                        <LevelPill level={c.value} />
                      </dt>
                      <dd className="text-muted-foreground">{c.reads}</dd>
                    </div>
                  ))}
              </dl>
              <p className="text-muted-foreground border-t pt-3">
                People join by signing up with their work email. New accounts
                start as User with Low clearance; an admin raises it here.
                Answers, search results and citations never include a document
                above the reader&rsquo;s clearance.
              </p>
            </aside>
          </div>
        </div>

        {editing ? (
          <ChangeClearanceDialog
            target={editing}
            isSelf={editing.id === currentUserId}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              void fetchUsers();
            }}
          />
        ) : null}
      </PageBody>
    </>
  );
}
