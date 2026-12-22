'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';

import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Loader2,
  Search,
  Shield,
  Users,
  X,
} from 'lucide-react';

import { PageBody, PageHeader } from '@kit/ui/page';
import { Skeleton } from '@kit/ui/skeleton';

// ─── Types ───────────────────────────────────────────────────────────────────
type AppRole = 'admin' | 'user';
type CriticalityLevel = 'low' | 'medium' | 'high';

interface UserAccount {
  id: string;
  name: string;
  email: string | null;
  role: AppRole;
  criticality_level: CriticalityLevel;
  created_at: string | null;
}

// ─── Badge helpers ───────────────────────────────────────────────────────────
const criticalityColors: Record<CriticalityLevel, string> = {
  low: 'bg-success-subtle text-success  border-success/30',
  medium: 'bg-warning-subtle text-warning  border-warning/30',
  high: 'bg-danger-subtle text-danger  border-danger/30',
};

const roleColors: Record<AppRole, string> = {
  admin: 'bg-primary/10 text-primary  border-primary/30',
  user: 'bg-info-subtle text-info  border-info/30',
};

function Badge({
  children,
  className,
}: {
  children: React.ReactNode;
  className: string;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-sm px-1.5 py-0.5 text-xs font-medium capitalize ${className}`}
    >
      {children}
    </span>
  );
}

// ─── Change Dialog ───────────────────────────────────────────────────────────
function ChangeCriticalityDialog({
  targetUser,
  currentAdminId,
  onClose,
  onSaved,
}: {
  targetUser: UserAccount;
  currentAdminId: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [newLevel, setNewLevel] = useState<CriticalityLevel>(
    targetUser.criticality_level,
  );
  const [confirmed, setConfirmed] = useState(false);

  const isSelf = targetUser.id === currentAdminId;
  const isChangingAdmin = targetUser.role === 'admin';

  const handleSubmit = () => {
    setError(null);

    if (isSelf && !confirmed) {
      setError('Please confirm you want to change your own permissions.');
      return;
    }

    startTransition(async () => {
      try {
        const res = await fetch(`/api/admin/users/${targetUser.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ criticality_level: newLevel }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || 'Update failed');
          return;
        }
        onSaved();
      } catch {
        setError('Network error');
      }
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
      <div className="border-border/60 bg-card mx-4 w-full max-w-md rounded-md border p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <h3 className="text-lg font-semibold">Change clearance</h3>
          <button
            onClick={onClose}
            className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-lg p-1.5 transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="bg-muted/40 mb-4 rounded-lg p-3">
          <p className="text-sm">
            <span className="font-medium">{targetUser.name}</span>
            <br />
            <span className="text-muted-foreground">{targetUser.email}</span>
          </p>
        </div>

        {(isSelf || isChangingAdmin) && (
          <div className="border-warning/30 bg-warning-subtle mb-4 flex items-start gap-2 rounded-lg border p-3">
            <AlertTriangle className="text-warning mt-0.5 h-4 w-4 shrink-0" />
            <p className="text-warning text-sm">
              {isSelf
                ? 'Warning: You are modifying your own account.'
                : 'Warning: You are modifying another admin account.'}
            </p>
          </div>
        )}

        <div className="mb-5 space-y-2">
          <label className="text-sm font-medium">New clearance</label>
          <div className="flex gap-3">
            {(['low', 'medium', 'high'] as const).map((level) => (
              <button
                key={level}
                type="button"
                onClick={() => setNewLevel(level)}
                className={`flex-1 rounded-lg border-2 px-4 py-2.5 text-sm font-medium capitalize transition-all ${
                  newLevel === level
                    ? `${criticalityColors[level]} border-current`
                    : 'border-border/40 text-muted-foreground hover:border-border'
                }`}
              >
                {level}
              </button>
            ))}
          </div>
        </div>

        {isSelf && (
          <label className="mb-4 flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="border-border rounded"
            />
            I confirm I want to change my own permissions
          </label>
        )}

        {error && (
          <p className="bg-destructive/10 text-destructive mb-4 rounded-lg px-3 py-2 text-sm">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-3">
          <button
            onClick={onClose}
            className="border-border/60 text-muted-foreground hover:bg-muted rounded-lg border px-4 py-2 text-sm font-medium transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={isPending || newLevel === targetUser.criticality_level}
            className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center gap-2 rounded-lg px-5 py-2 text-sm font-semibold transition-all disabled:opacity-50"
          >
            {isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CheckCircle2 className="h-4 w-4" />
            )}
            Apply Change
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Main Page Component ─────────────────────────────────────────────────────
export default function AdminUsersPage() {
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  const [currentAdminId, setCurrentAdminId] = useState<string | null>(null);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/users');
      const data = await res.json();
      if (res.ok) {
        setUsers(data.users || []);
        // Find the admin user to know self
        const adminUser = data.users?.find(
          (u: UserAccount) => u.role === 'admin',
        );
        if (adminUser) setCurrentAdminId(adminUser.id);
      }
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  const filtered = users.filter(
    (u) =>
      (u.name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (u.email || '').toLowerCase().includes(searchQuery.toLowerCase()),
  );

  return (
    <>
      <PageHeader
        title="Users"
        description="Roles and the document criticality each person is cleared to read."
      ></PageHeader>
      <PageBody>
        <div className="mb-8 flex flex-col gap-4">
          {/* Stats */}
          <div className="grid gap-4 sm:grid-cols-5">
            {[
              {
                label: 'Users',
                value: users.length,
                icon: Users,
                color: 'text-foreground',
              },
              {
                label: 'Admins',
                value: users.filter((u) => u.role === 'admin').length,
                icon: Shield,
                color: 'text-primary ',
              },
              {
                label: 'Low clearance',
                value: users.filter((u) => u.criticality_level === 'low')
                  .length,
                color: 'text-success ',
              },
              {
                label: 'Medium clearance',
                value: users.filter((u) => u.criticality_level === 'medium')
                  .length,
                color: 'text-warning ',
              },
              {
                label: 'High clearance',
                value: users.filter((u) => u.criticality_level === 'high')
                  .length,
                color: 'text-danger ',
              },
            ].map((stat) => (
              <div
                key={stat.label}
                className="border-border/40 bg-card/50 rounded-md border p-4"
              >
                <p className="text-muted-foreground text-xs font-medium">
                  {stat.label}
                </p>
                <p className={`mt-1 text-2xl font-bold ${stat.color}`}>
                  {stat.value}
                </p>
              </div>
            ))}
          </div>

          {/* Search */}
          <div className="relative">
            <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search users by name or email…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="border-border/60 bg-background focus:border-primary focus:ring-primary/30 w-full rounded-lg border py-2.5 pr-4 pl-10 text-sm transition-colors outline-none focus:ring-1"
            />
          </div>

          {/* Users table */}
          <div className="border-border/40 bg-card overflow-hidden rounded-md border">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-border/40 bg-muted/30 border-b">
                    <th className="px-4 py-3 text-left font-semibold">Name</th>
                    <th className="px-4 py-3 text-left font-semibold">Email</th>
                    <th className="px-4 py-3 text-left font-semibold">Role</th>
                    <th className="px-4 py-3 text-left font-semibold">
                      Clearance
                    </th>
                    <th className="hidden px-4 py-3 text-left font-semibold md:table-cell">
                      Created
                    </th>
                    <th className="px-4 py-3 text-right font-semibold">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-4">
                        <div
                          className="flex flex-col gap-2"
                          aria-label="Loading"
                        >
                          <Skeleton className="h-6 w-full" />
                          <Skeleton className="h-6 w-full" />
                          <Skeleton className="h-6 w-4/5" />
                        </div>
                      </td>
                    </tr>
                  ) : filtered.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="text-muted-foreground px-4 py-12 text-center"
                      >
                        <Users className="mx-auto h-8 w-8 opacity-40" />
                        <p className="mt-2 font-medium">No users found</p>
                      </td>
                    </tr>
                  ) : (
                    filtered.map((user) => (
                      <tr
                        key={user.id}
                        className="border-border/20 hover:bg-muted/20 border-b transition-colors"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            {user.role === 'admin' && (
                              <Shield className="text-primary h-4 w-4" />
                            )}
                            <span className="font-medium">{user.name}</span>
                          </div>
                        </td>
                        <td className="text-muted-foreground px-4 py-3">
                          {user.email || '—'}
                        </td>
                        <td className="px-4 py-3">
                          <Badge className={roleColors[user.role]}>
                            {user.role}
                          </Badge>
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            className={
                              criticalityColors[user.criticality_level]
                            }
                          >
                            {user.criticality_level}
                          </Badge>
                        </td>
                        <td className="text-muted-foreground hidden px-4 py-3 text-xs md:table-cell">
                          {user.created_at
                            ? new Date(user.created_at).toLocaleDateString(
                                'en-GB',
                                {
                                  day: 'numeric',
                                  month: 'short',
                                  year: 'numeric',
                                },
                              )
                            : '—'}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => setEditingUser(user)}
                            className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors"
                          >
                            <ChevronDown className="h-3.5 w-3.5" />
                            Change clearance
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Change dialog */}
          {editingUser && (
            <ChangeCriticalityDialog
              targetUser={editingUser}
              currentAdminId={currentAdminId}
              onClose={() => setEditingUser(null)}
              onSaved={() => {
                setEditingUser(null);
                fetchUsers();
              }}
            />
          )}
        </div>
      </PageBody>
    </>
  );
}
