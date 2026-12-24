'use client';

import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from 'react';

import {
  type Column,
  type ColumnDef,
  type RowData,
  type VisibilityState,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Plus,
  Save,
  Search,
  Trash2,
  WrapText,
} from 'lucide-react';

import {
  type ActionPriority,
  type ApTable,
} from '@kit/quality/action-priority';
import {
  PFMEA_ACTION_STATUSES,
  PFMEA_ACTION_STATUS_LABEL,
  type PfmeaActionStatus,
} from '@kit/quality/pfmea';
import { Button } from '@kit/ui/button';
import { Input } from '@kit/ui/input';
import { cn } from '@kit/ui/utils';

import { ApBadge, apLabel } from '~/components/quality/ap-badge';
import { formatDate, relativeDue, todayIso } from '~/components/quality/format';
import { type StatusTone, statusToneClass } from '~/components/quality/pills';
import { AP_ORDER, daysBetween } from '~/lib/cockpit';
import {
  type EditableRow,
  type PfmeaField,
  type PfmeaRatingField,
  type PfmeaRevisedRatingField,
  type PfmeaTextField,
  apCounts,
  emptyRow,
  fromRaw,
  hasPlannedAction,
  isActionOverdue,
  needsAction,
  rowActionPriority,
  rowProblems,
  rowRevisedActionPriority,
  toDraft,
} from '~/lib/pfmea-grid';
import { useUnsavedChangesGuard } from '~/lib/unsaved-changes';

declare module '@tanstack/react-table' {
  interface TableMeta<TData extends RowData> {
    update: (key: string, field: PfmeaField, value: string) => void;
    apOf: (row: TData) => ActionPriority | null;
    revisedApOf: (row: TData) => ActionPriority | null;
    /** Whether the row's empty step-6 cells are a gap (see step6Empty). */
    stepSixGapOf: (row: TData) => boolean;
    /** Whether the row's empty result cells are a gap: only once the action is completed. */
    resultGapOf: (row: TData) => boolean;
    /** Today as YYYY-MM-DD, for overdue target dates. */
    today: string;
    /** Stable 1-based row number in saved order, independent of sorting and filtering. */
    numberOf: (key: string) => number;
  }
  // Declaration merging requires the library's own type parameter names, even unused.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData extends RowData, TValue> {
    width?: string;
    title?: string;
    sortKey?: 'processStep' | 'severity' | 'occurrence' | 'detection' | 'ap';
    /** Stays in view while the wide form scrolls sideways. */
    sticky?: boolean;
  }
}

type SortKey = 'processStep' | 'severity' | 'occurrence' | 'detection' | 'ap';
type Sort = { key: SortKey; desc: boolean } | null;
type Status =
  | { kind: 'idle' }
  | { kind: 'saved' }
  | { kind: 'error'; message: string }
  | { kind: 'deleted'; row: EditableRow; index: number };

const TEXT_LABEL: Record<PfmeaTextField, string> = {
  processStep: 'Process step',
  processFunction: 'Function',
  failureEffect: 'Failure effect',
  failureMode: 'Failure mode',
  failureCause: 'Failure cause',
  preventionControl: 'Prevention control',
  detectionControl: 'Detection control',
};
type FreeTextField =
  | PfmeaTextField
  | 'preventionAction'
  | 'detectionAction'
  | 'responsible'
  | 'actionTaken';

/** What an empty cell shows: one en dash in every column, as in the rest of the app. */
const EMPTY_CELL = '\u2013';
/**
 * The empty text of a step-6 cell. Blank means nothing to do: the row has no
 * planned action and is not AP High. A dash marks a gap: a field missing from
 * a planned action, or an AP High row that still needs one (AIAG-VDA).
 * Result cells (action taken, completion, revised ratings) are due only once
 * the action is completed, so before that they stay blank.
 */
function step6Empty(gap: boolean): string {
  return gap ? EMPTY_CELL : '';
}

const FREE_TEXT_LABEL: Record<FreeTextField, string> = {
  ...TEXT_LABEL,
  preventionAction: 'Prevention action',
  detectionAction: 'Detection action',
  responsible: 'Responsible',
  actionTaken: 'Action taken',
};
/** Widths of the rating and AP columns, too narrow for a group label. */
const RATING_WIDTHS: ReadonlySet<string> = new Set(['w-11', 'w-12']);

const OPTIONAL_TEXT: ReadonlySet<FreeTextField> = new Set([
  'preventionControl',
  'detectionControl',
  'preventionAction',
  'detectionAction',
  'responsible',
  'actionTaken',
]);
/** Left stripe of a row with open High risk. */
const HIGH_RISK_MARKER = 'bg-ap-high';

/** Open High risk, marked by the row stripe: a completed action that lowered the AP clears it. */
function isOpenHighRisk(
  ap: ActionPriority | null,
  revised: ActionPriority | null,
): boolean {
  return ap === 'H' && (revised === null || revised === 'H');
}
const STEP6_TEXT: ReadonlySet<FreeTextField> = new Set([
  'preventionAction',
  'detectionAction',
  'responsible',
  'actionTaken',
]);
/** The two action texts: a planned action needs one of them, not both. */
const ACTION_TEXT: ReadonlySet<FreeTextField> = new Set([
  'preventionAction',
  'detectionAction',
]);

function hasActionText(row: EditableRow): boolean {
  return (
    row.preventionAction.trim() !== '' || row.detectionAction.trim() !== ''
  );
}
/** Borders of sticky cells in a collapsed table scroll away with it, so the edge is drawn inside the cell. */
const STICKY_EDGE =
  'after:bg-border after:absolute after:inset-y-0 after:right-0 after:w-px';
/** The last frozen column also casts a shadow over the cells scrolling beneath it. */
const STICKY_SHADOW = 'shadow-[var(--qp-shadow-sticky-edge)]';
/** Two lines of text at rest; the whole text while the cell is edited or with "Wrap text" on (data-wrap on the grid). */
const CLAMPED_TEXT =
  'max-h-[calc(2lh+0.5rem)] overflow-hidden focus-visible:max-h-none group-data-[wrap=true]/grid:max-h-none';

type AnyRatingField = PfmeaRatingField | PfmeaRevisedRatingField;
const RATING_LABEL: Record<AnyRatingField, { short: string; long: string }> = {
  severity: { short: 'S', long: 'Severity' },
  occurrence: { short: 'O', long: 'Occurrence' },
  detection: { short: 'D', long: 'Detection' },
  revisedSeverity: { short: 'S', long: 'Severity after the action' },
  revisedOccurrence: { short: 'O', long: 'Occurrence after the action' },
  revisedDetection: { short: 'D', long: 'Detection after the action' },
};
function isBaseRating(field: AnyRatingField): field is PfmeaRatingField {
  return (
    field === 'severity' || field === 'occurrence' || field === 'detection'
  );
}
const AP_RANK: Record<ActionPriority, number> = { H: 0, M: 1, L: 2 };

/** How long an exported file's object URL lives before it is revoked. */
const DOWNLOAD_URL_LIFETIME_MS = 60_000;

const serialize = (rows: readonly EditableRow[]) =>
  JSON.stringify(rows.map(({ key: _key, ...rest }) => rest));

function matchesText(row: EditableRow, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return (Object.keys(FREE_TEXT_LABEL) as FreeTextField[]).some((field) =>
    row[field].toLowerCase().includes(needle),
  );
}

function TextCell({
  row,
  field,
  number,
  gap = false,
  needed = false,
  onChange,
}: {
  row: EditableRow;
  field: FreeTextField;
  number: number;
  /** For step-6 fields: an empty cell is a gap (see step6Empty). */
  gap?: boolean;
  /** An AP High row with no action: the empty cell says an action is needed. */
  needed?: boolean;
  onChange: (value: string) => void;
}) {
  const required = !OPTIONAL_TEXT.has(field);
  const missing = required && row[field].trim() === '';
  // At rest the textarea's own text is hidden under a two-line clamp that ends
  // in an ellipsis (a textarea cannot); editing shows the whole text.
  return (
    <div className="group/text relative">
      <textarea
        value={row[field]}
        onChange={(e) => onChange(e.target.value)}
        aria-label={`${FREE_TEXT_LABEL[field]}, row ${number}`}
        aria-invalid={missing || undefined}
        // An empty step-6 cell is blank when nothing is to be done and a dash when it is a gap (step6Empty).
        placeholder={
          required
            ? 'Required'
            : needed
              ? 'Action needed'
              : STEP6_TEXT.has(field)
                ? step6Empty(gap)
                : 'None'
        }
        rows={1}
        title={row[field] || undefined}
        className={cn(
          'block [field-sizing:content] min-h-8 w-full resize-none rounded-sm border border-transparent bg-transparent px-1.5 py-1 text-sm leading-snug',
          CLAMPED_TEXT,
          'focus-visible:text-foreground placeholder:text-muted-foreground text-transparent caret-current',
          'hover:border-border focus-visible:border-ring focus-visible:bg-background focus-visible:outline-none',
          missing && 'placeholder:text-danger bg-danger-subtle',
          needed && 'placeholder:text-foreground placeholder:font-medium',
        )}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 border border-transparent px-1.5 py-1 text-sm leading-snug break-words group-focus-within/text:hidden"
      >
        <span className="line-clamp-2 group-data-[wrap=true]/grid:line-clamp-none">
          {row[field]}
        </span>
      </div>
    </div>
  );
}

function RatingCell({
  row,
  field,
  index,
  number,
  gap = false,
  onChange,
}: {
  row: EditableRow;
  field: AnyRatingField;
  /** Position in the visible order, for arrow-key navigation. */
  index: number;
  number: number;
  /** For revised ratings: an empty cell is a gap (see step6Empty). */
  gap?: boolean;
  onChange: (value: string) => void;
}) {
  const invalid = rowProblems(row)[field] !== undefined;
  // Arrow keys and Enter move between rows in the same rating column, as in a spreadsheet.
  function move(e: KeyboardEvent<HTMLInputElement>) {
    const step =
      e.key === 'ArrowUp'
        ? -1
        : e.key === 'ArrowDown' || e.key === 'Enter'
          ? 1
          : 0;
    if (step === 0) return;
    const target = document.querySelector<HTMLInputElement>(
      `[data-rating="${field}-${index + step}"]`,
    );
    if (target) {
      e.preventDefault();
      target.focus();
      target.select();
    }
  }
  return (
    <input
      value={row[field]}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={move}
      onFocus={(e) => e.target.select()}
      inputMode="numeric"
      maxLength={2}
      data-rating={`${field}-${index}`}
      aria-label={`${RATING_LABEL[field].long}, row ${number}, 1 to 10`}
      aria-invalid={invalid || undefined}
      placeholder={isBaseRating(field) ? EMPTY_CELL : step6Empty(gap)}
      className={cn(
        'placeholder:text-muted-foreground block h-8 w-full rounded-sm border border-transparent bg-transparent text-center text-base tabular-nums placeholder:font-normal',
        // Result ratings are secondary to the current ones they revise.
        isBaseRating(field) ? 'font-semibold' : 'text-muted-foreground',
        'hover:border-border focus-visible:border-ring focus-visible:bg-background focus-visible:outline-none',
        invalid && 'bg-danger-subtle text-danger font-semibold',
      )}
    />
  );
}

const cellInput =
  'hover:border-border focus-visible:border-ring focus-visible:bg-background block h-8 w-full rounded-sm border border-transparent bg-transparent px-1.5 text-sm focus-visible:outline-none';

const DATE_LABEL = {
  targetDate: 'Target date',
  completionDate: 'Completion date',
} as const;

function DateCell({
  row,
  field,
  number,
  overdue = false,
  today,
  gap = false,
  onChange,
}: {
  row: EditableRow;
  field: keyof typeof DATE_LABEL;
  number: number;
  /** A target date passed with the action still to be done. */
  overdue?: boolean;
  /** Today as YYYY-MM-DD in the plant's time zone. */
  today: string;
  /** An empty cell is a gap (see step6Empty). */
  gap?: boolean;
  onChange: (value: string) => void;
}) {
  const invalid = rowProblems(row)[field] !== undefined;
  const value = row[field];
  // The native date field shows a locale placeholder (mm/dd/yyyy) in every empty
  // row; at rest the cell shows the date as written elsewhere, or the empty
  // text of the other step-6 cells (step6Empty).
  const [editing, setEditing] = useState(false);
  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        onFocus={() => setEditing(true)}
        aria-label={`${DATE_LABEL[field]}, row ${number}: ${value ? formatDate(value) : 'not set'}${overdue ? ', overdue' : ''}`}
        className={cn(
          cellInput,
          'h-auto min-h-8 py-1 text-left tabular-nums',
          !value && 'text-muted-foreground',
          invalid && 'bg-danger-subtle text-danger',
        )}
      >
        {value ? formatDate(value) : step6Empty(gap)}
        {overdue ? (
          <span className="text-danger block text-xs font-medium">
            {relativeDue(daysBetween(today, value.trim()))}
          </span>
        ) : null}
      </button>
    );
  }
  return (
    <input
      type="date"
      // Mounted on click or focus, so focus moves straight into the field.
      autoFocus
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onBlur={() => setEditing(false)}
      aria-label={`${DATE_LABEL[field]}, row ${number}`}
      aria-invalid={invalid || undefined}
      className={cn(
        cellInput,
        'text-xs tabular-nums',
        invalid && 'bg-danger-subtle text-danger',
      )}
    />
  );
}

/** Step-6 status in the one status-pill vocabulary of the app. */
const ACTION_STATUS_TONE: Record<PfmeaActionStatus, StatusTone> = {
  open: 'neutral',
  decision_pending: 'warning',
  implementation_pending: 'info',
  completed: 'success',
  not_implemented: 'neutral',
};

/**
 * The first column of the failure, risk and optimisation groups: a rule down
 * the body continues the group dividers of the header, so the AIAG-VDA steps
 * stay apart while the form scrolls.
 */
function startsGroup(column: Column<EditableRow>): boolean {
  const parent = column.parent;
  return (
    parent !== undefined &&
    parent.id !== 'structure' &&
    // The frozen process-step column already draws the edge before it.
    parent.id !== 'function' &&
    parent.getLeafColumns().find((c) => c.getIsVisible())?.id === column.id
  );
}

/**
 * The form is about 2,800 px wide. Each view keeps the process step and the
 * chain it belongs to, and shows one AIAG-VDA step, so the columns being
 * worked on fit the screen without scrolling half a column under the
 * frozen ones.
 */
type StepView = 'all' | 'failure' | 'risk' | 'optimization';
const STEP_VIEWS: ReadonlyArray<{
  id: StepView;
  label: string;
  columns?: readonly string[];
}> = [
  { id: 'all', label: 'All columns' },
  {
    id: 'failure',
    label: 'Failure analysis',
    columns: [
      'processStep',
      'processFunction',
      'failureEffect',
      'severity',
      'failureMode',
      'failureCause',
    ],
  },
  {
    id: 'risk',
    label: 'Risk analysis',
    // Severity stays in view: the AP shown here is computed from S, O and D.
    columns: [
      'processStep',
      'failureMode',
      'severity',
      'failureCause',
      'preventionControl',
      'occurrence',
      'detectionControl',
      'detection',
      'ap',
    ],
  },
  {
    id: 'optimization',
    label: 'Optimisation',
    // The failure analysis is one view away; here the step, the failure mode
    // the action answers (rows of one step differ only by it), the ratings
    // before and after, and the action fit on one screen at 1920 px.
    columns: [
      'processStep',
      'failureMode',
      // The ratings before the action, next to the revised ones under "result".
      // Severity follows the effect and rarely moves with an action: the
      // current AP carries it, and the result group shows the revised S. Left
      // out here so the result's O, D and AP stay on screen at 1920 px.
      'occurrence',
      'detection',
      'ap',
      'preventionAction',
      'detectionAction',
      'responsible',
      'targetDate',
      'actionStatus',
      'actionTaken',
      'completionDate',
      'revisedSeverity',
      'revisedOccurrence',
      'revisedDetection',
      'revisedAp',
    ],
  },
];

/** Pixel width of a Tailwind `w-N` class (N quarter-rems of 4 px). */
function widthPx(width: string | undefined): number {
  const match = width ? /^w-(\d+)$/.exec(width) : null;
  return match ? Number(match[1]) * 4 : 0;
}
/** Width of the frozen row-number column (`w-10`). */
const ROW_NUMBER_PX = 40;

/** The row's status is free text until saved; an unknown value reads as neutral. */
function actionStatusTone(status: string): StatusTone {
  return (PFMEA_ACTION_STATUSES as readonly string[]).includes(status)
    ? ACTION_STATUS_TONE[status as PfmeaActionStatus]
    : 'neutral';
}

function StatusCell({
  row,
  number,
  gap = false,
  onChange,
}: {
  row: EditableRow;
  number: number;
  /** An empty status is a gap (see step6Empty). */
  gap?: boolean;
  onChange: (value: string) => void;
}) {
  // The chevron appears on hover and focus only, so a column of unused selects reads as text.
  return (
    <div className="group/status relative">
      <select
        value={row.actionStatus}
        onChange={(e) => onChange(e.target.value)}
        aria-label={`Action status, row ${number}`}
        className={cn(
          'hover:border-border focus-visible:border-ring my-1.5 block [field-sizing:content] h-5 max-w-full appearance-none rounded-sm border border-transparent px-1.5 text-xs font-medium group-focus-within/status:pr-6 group-hover/status:pr-6 focus-visible:outline-none',
          row.actionStatus
            ? statusToneClass(actionStatusTone(row.actionStatus))
            : // Blank until the row is pointed at or focused, so a column of rows without an action stays quiet.
              'group-hover/status:text-muted-foreground focus-visible:text-muted-foreground pointer-coarse:text-muted-foreground bg-transparent text-transparent',
        )}
      >
        <option value="" className="text-foreground">
          No action
        </option>
        {PFMEA_ACTION_STATUSES.map((status) => (
          <option key={status} value={status} className="text-foreground">
            {PFMEA_ACTION_STATUS_LABEL[status]}
          </option>
        ))}
      </select>
      {row.actionStatus || !gap ? null : (
        <span
          aria-hidden
          className="text-muted-foreground pointer-events-none absolute inset-y-0 left-1.5 flex items-center text-sm group-focus-within/status:hidden group-hover/status:hidden pointer-coarse:hidden"
        >
          {EMPTY_CELL}
        </span>
      )}
      <ChevronDown
        className="text-muted-foreground pointer-events-none absolute top-2 right-1 h-4 w-4 opacity-0 group-focus-within/status:opacity-100 group-hover/status:opacity-100"
        aria-hidden
      />
    </div>
  );
}

function SortButton({
  label,
  sortKey,
  sort,
  onSort,
}: {
  label: string;
  sortKey: SortKey;
  sort: Sort;
  onSort: (key: SortKey) => void;
}) {
  const active = sort?.key === sortKey;
  const Icon = !active ? ArrowUpDown : sort.desc ? ArrowDown : ArrowUp;
  return (
    <button
      type="button"
      onClick={() => onSort(sortKey)}
      className="hover:text-foreground focus-visible:text-foreground inline-flex items-center gap-1 rounded-sm focus-visible:underline focus-visible:outline-none"
      aria-label={`Sort by ${label}${active ? (sort.desc ? ', currently descending' : ', currently ascending') : ''}`}
    >
      {label}
      <Icon className={cn('h-3 w-3', !active && 'opacity-40')} aria-hidden />
    </button>
  );
}

export function PfmeaGrid({
  reportId,
  initialRows,
  invalidRows,
  apTable,
}: {
  reportId: string;
  initialRows: unknown[];
  invalidRows: unknown[];
  apTable: ApTable;
}) {
  // Rows the model produced that failed validation are added to the grid, flagged, so nothing is lost.
  // Keys come from the position at load, so server and client render the same markup.
  const [rows, setRows] = useState<EditableRow[]>(() =>
    [
      ...initialRows,
      ...invalidRows.map((item) =>
        item !== null && typeof item === 'object' && 'raw' in item
          ? item.raw
          : item,
      ),
    ].map((raw, i) => fromRaw(raw, `row-${i}`)),
  );
  const keySeed = useRef(rows.length);
  const [baseline, setBaseline] = useState(() => serialize(rows));
  const [query, setQuery] = useState('');
  const [apFilter, setApFilter] = useState<ActionPriority | 'all'>('all');
  const [stepView, setStepView] = useState<StepView>('all');
  const [sort, setSort] = useState<Sort>(null);
  // The sorted order is frozen when the user sorts, so a row does not jump away while its ratings are typed.
  const [order, setOrder] = useState<string[] | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [saving, startSaving] = useTransition();
  const [exporting, setExporting] = useState(false);
  const rowsRef = useRef(rows);
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);
  // The row holding focus stays visible while it is edited, even if an edit makes it stop matching the filters.
  const [pinnedKey, setPinnedKey] = useState<string | null>(null);
  // A button on the right edge says more columns are off screen and scrolls to them; it goes once the table is scrolled to the end.
  const scrollRef = useRef<HTMLDivElement>(null);
  const [hiddenColumns, setHiddenColumns] = useState(0);
  const [wrap, setWrap] = useState(false);
  const moreRight = hiddenColumns > 0;
  const frameRef = useRef(0);
  const measureMoreRight = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    // Column headers (the last header row) that start beyond the visible edge.
    const edge = el.scrollLeft + el.clientWidth - 1;
    const headers = el.querySelectorAll<HTMLElement>('thead tr:last-child th');
    let hidden = 0;
    headers.forEach((th) => {
      if (th.offsetLeft + th.offsetWidth / 2 > edge) hidden += 1;
    });
    setHiddenColumns(hidden);
  }, []);
  // Measured at most once per frame: scroll events fire faster than paint.
  const updateMoreRight = useCallback(() => {
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      measureMoreRight();
    });
  }, [measureMoreRight]);
  const scrollRight = useCallback(() => {
    const el = scrollRef.current;
    if (el) el.scrollBy({ left: el.clientWidth * 0.6, behavior: 'smooth' });
  }, []);
  // The container and the table change size with the window, the sidebar
  // and "Wrap text"; observing both keeps the count current.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(updateMoreRight);
    observer.observe(el);
    const table = el.querySelector('table');
    if (table) observer.observe(table);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
    };
  }, [updateMoreRight]);
  // A narrower view may fit the screen; start it at the first column.
  useEffect(() => {
    scrollRef.current?.scrollTo({ left: 0 });
    updateMoreRight();
  }, [stepView, updateMoreRight]);

  const revisedApOf = useCallback(
    (row: EditableRow) => rowRevisedActionPriority(row, apTable),
    [apTable],
  );
  // Local calendar date; a target date is overdue from the day after it.
  const [today] = useState(() => todayIso());
  const apOf = useCallback(
    (row: EditableRow) => rowActionPriority(row, apTable),
    [apTable],
  );
  // A dash marks a field missing from a planned action; an AP High row with
  // no action says so once, in its prevention-action cell (TextCell `needed`).
  const stepSixGapOf = useCallback(
    (row: EditableRow) => hasPlannedAction(row),
    [],
  );
  const resultGapOf = useCallback(
    (row: EditableRow) => stepSixGapOf(row) && row.actionStatus === 'completed',
    [stepSixGapOf],
  );
  const serialized = useMemo(() => serialize(rows), [rows]);
  const dirty = serialized !== baseline;
  const problemRows = rows.filter(
    (r) => Object.keys(rowProblems(r)).length > 0,
  ).length;
  const counts = apCounts(rows.map(apOf));
  const withoutAction = rows.filter((r) => needsAction(r, apOf(r))).length;
  const highRiskRows = rows.filter((r) =>
    isOpenHighRisk(apOf(r), revisedApOf(r)),
  ).length;
  const numbers = useMemo(
    () => new Map(rows.map((r, i) => [r.key, i + 1])),
    [rows],
  );
  const numberOf = useCallback(
    (key: string) => numbers.get(key) ?? 0,
    [numbers],
  );

  const update = useCallback(
    (key: string, field: PfmeaField, value: string) => {
      setRows((current) =>
        current.map((r) => (r.key === key ? { ...r, [field]: value } : r)),
      );
      // Any edit clears the last message: a save error described rows that have changed,
      // and the live "N rows need attention" count takes over.
      setStatus((s) => (s.kind === 'idle' ? s : { kind: 'idle' }));
    },
    [],
  );

  const remove = useCallback((key: string) => {
    const index = rowsRef.current.findIndex((r) => r.key === key);
    const row = rowsRef.current[index];
    if (!row) return;
    setRows((current) => current.filter((r) => r.key !== key));
    setStatus({ kind: 'deleted', row, index });
  }, []);

  function undoDelete() {
    if (status.kind !== 'deleted') return;
    const { row, index } = status;
    setRows((current) => [
      ...current.slice(0, index),
      row,
      ...current.slice(index),
    ]);
    setStatus({ kind: 'idle' });
  }

  function addRow() {
    const last = rowsRef.current.at(-1);
    const row = emptyRow(`row-${keySeed.current++}`, last?.processStep ?? '');
    setRows((current) => [...current, row]);
    setOrder((current) => (current ? [...current, row.key] : current));
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLTextAreaElement>(`[data-row="${row.key}"] textarea`)
        ?.focus(),
    );
  }

  function applySort(key: SortKey) {
    const next: Sort =
      sort?.key === key
        ? sort.desc
          ? null
          : { key, desc: true }
        : { key, desc: false };
    setSort(next);
    if (!next) return setOrder(null);
    const value = (r: EditableRow): number | string => {
      if (key === 'processStep') return r.processStep.toLowerCase();
      if (key === 'ap') {
        const ap = apOf(r);
        return ap === null ? 3 : AP_RANK[ap];
      }
      const n = Number(r[key]);
      return Number.isFinite(n) && r[key].trim() !== '' ? -n : 1;
    };
    // Default direction puts the riskiest rows first: High AP, highest ratings.
    const sorted = [...rowsRef.current].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      const cmp = va < vb ? -1 : va > vb ? 1 : 0;
      return next.desc ? -cmp : cmp;
    });
    setOrder(sorted.map((r) => r.key));
  }

  const ordered = useMemo(() => {
    if (!order) return rows;
    const position = new Map(order.map((key, i) => [key, i]));
    return [...rows].sort(
      (a, b) =>
        (position.get(a.key) ?? Infinity) - (position.get(b.key) ?? Infinity),
    );
  }, [rows, order]);

  const visible = useMemo(
    () =>
      ordered.filter(
        (r) =>
          r.key === pinnedKey ||
          ((apFilter === 'all' || apOf(r) === apFilter) &&
            matchesText(r, query)),
      ),
    [ordered, apFilter, apOf, query, pinnedKey],
  );

  const save = useCallback(() => {
    if (problemRows > 0) {
      setStatus({
        kind: 'error',
        message: `${problemRows} row${problemRows === 1 ? ' needs' : 's need'} attention before saving: fill the required cells and use whole ratings from 1 to 10.`,
      });
      return;
    }
    const snapshot = rowsRef.current;
    startSaving(async () => {
      try {
        const response = await fetch(`/api/qms/pfmea/${reportId}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ rows: snapshot.map(toDraft) }),
        });
        const body = (await response.json().catch(() => ({}))) as {
          error?: string;
          rows?: Array<{ id?: string }>;
        };
        if (!response.ok) {
          setStatus({
            kind: 'error',
            message: body.error ?? 'The PFMEA could not be saved. Try again.',
          });
          return;
        }
        // The server gives new rows their stable id; keep it so the next save sends it back.
        const savedIds = new Map(
          snapshot.map((row, i) => [row.key, body.rows?.[i]?.id ?? row.id]),
        );
        const withIds = (row: EditableRow) => {
          const id = savedIds.get(row.key);
          return id !== undefined && row.id !== id ? { ...row, id } : row;
        };
        setRows((current) => current.map(withIds));
        setBaseline(serialize(snapshot.map(withIds)));
        setStatus({ kind: 'saved' });
      } catch {
        setStatus({
          kind: 'error',
          message:
            'The server could not be reached. Your edits are still here; try again.',
        });
      }
    });
  }, [problemRows, reportId]);

  // Ctrl+S must respect the same conditions as the Save button.
  const canSave = dirty && !saving;
  const canSaveRef = useRef(canSave);
  useEffect(() => {
    canSaveRef.current = canSave;
  }, [canSave]);

  async function exportExcel() {
    setExporting(true);
    try {
      const response = await fetch('/api/qms/export', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'pfmea', id: reportId, format: 'xlsx' }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        setStatus({
          kind: 'error',
          message: body.error ?? 'The Excel export failed. Try again.',
        });
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download =
        /filename="([^"]+)"/.exec(
          response.headers.get('content-disposition') ?? '',
        )?.[1] ?? `PFMEA_${reportId}.xlsx`;
      link.click();
      // Revoked later: some browsers cancel a download whose URL is revoked at once.
      setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS);
    } catch {
      setStatus({
        kind: 'error',
        message:
          'The server could not be reached. The export did not run; try again.',
      });
    } finally {
      setExporting(false);
    }
  }

  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (canSaveRef.current) save();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);

  useUnsavedChangesGuard(dirty);

  const columns = useMemo<ColumnDef<EditableRow>[]>(() => {
    const text = (
      field: FreeTextField,
      width: string,
    ): ColumnDef<EditableRow> => ({
      id: field,
      header: FREE_TEXT_LABEL[field],
      meta: { width },
      cell: ({ row, table }) => (
        <TextCell
          row={row.original}
          field={field}
          number={table.options.meta!.numberOf(row.original.key)}
          gap={
            field === 'actionTaken'
              ? table.options.meta!.resultGapOf(row.original)
              : ACTION_TEXT.has(field)
                ? // One of the two actions is enough: the other stays blank.
                  table.options.meta!.stepSixGapOf(row.original) &&
                  !hasActionText(row.original)
                : STEP6_TEXT.has(field) &&
                  table.options.meta!.stepSixGapOf(row.original)
          }
          needed={
            field === 'preventionAction' &&
            needsAction(row.original, table.options.meta!.apOf(row.original))
          }
          onChange={(v) =>
            table.options.meta!.update(row.original.key, field, v)
          }
        />
      ),
    });
    const rating = (field: AnyRatingField): ColumnDef<EditableRow> => ({
      id: field,
      header: RATING_LABEL[field].short,
      meta: {
        width: 'w-11',
        title: RATING_LABEL[field].long,
        sortKey: isBaseRating(field) ? field : undefined,
      },
      cell: ({ row, table }) => (
        <RatingCell
          row={row.original}
          field={field}
          index={row.index}
          number={table.options.meta!.numberOf(row.original.key)}
          gap={table.options.meta!.resultGapOf(row.original)}
          onChange={(v) =>
            table.options.meta!.update(row.original.key, field, v)
          }
        />
      ),
    });
    // Column order and grouping follow the AIAG-VDA PFMEA form (steps 2 to 6).
    return [
      {
        id: 'structure',
        header: 'Structure analysis',
        columns: [
          {
            // Wide enough for its "Structure analysis" group header; the
            // scroll container's snap padding (scroll-pl) assumes this width.
            ...text('processStep', 'w-36'),
            meta: { width: 'w-36', sortKey: 'processStep', sticky: true },
          },
        ],
      },
      {
        id: 'function',
        header: 'Function analysis',
        columns: [text('processFunction', 'w-44')],
      },
      {
        id: 'failure',
        header: 'Failure analysis',
        columns: [
          text('failureEffect', 'w-48'),
          rating('severity'),
          text('failureMode', 'w-40'),
          text('failureCause', 'w-44'),
        ],
      },
      {
        id: 'risk',
        header: 'Risk analysis',
        columns: [
          text('preventionControl', 'w-44'),
          rating('occurrence'),
          text('detectionControl', 'w-44'),
          rating('detection'),
          {
            id: 'ap',
            header: 'AP',
            meta: { width: 'w-16', title: 'Action Priority', sortKey: 'ap' },
            cell: ({ row, table }) => {
              const ap = table.options.meta!.apOf(row.original);
              return (
                <div className="flex items-center gap-1 px-1.5 pt-1.5">
                  {ap ? (
                    <ApBadge ap={ap} />
                  ) : (
                    <span
                      className="text-muted-foreground text-xs"
                      title="Enter S, O and D from 1 to 10"
                    >
                      Pending
                    </span>
                  )}
                  {needsAction(row.original, ap) ? (
                    // The row's left bar and the action cell already say so;
                    // a third red mark here would compete with the pill.
                    <span className="sr-only">Action needed</span>
                  ) : null}
                </div>
              );
            },
          },
        ],
      },
      {
        id: 'optimization',
        header: 'Optimisation',
        columns: [
          text('preventionAction', 'w-36'),
          text('detectionAction', 'w-36'),
          text('responsible', 'w-28'),
          {
            id: 'targetDate',
            header: 'Target date',
            meta: { width: 'w-28' },
            cell: ({ row, table }) => (
              <DateCell
                row={row.original}
                today={table.options.meta!.today}
                gap={table.options.meta!.stepSixGapOf(row.original)}
                field="targetDate"
                number={table.options.meta!.numberOf(row.original.key)}
                overdue={isActionOverdue(
                  row.original,
                  table.options.meta!.today,
                )}
                onChange={(v) =>
                  table.options.meta!.update(row.original.key, 'targetDate', v)
                }
              />
            ),
          },
          {
            id: 'actionStatus',
            header: 'Status',
            meta: { width: 'w-40' },
            cell: ({ row, table }) => (
              <StatusCell
                row={row.original}
                gap={table.options.meta!.stepSixGapOf(row.original)}
                number={table.options.meta!.numberOf(row.original.key)}
                onChange={(v) =>
                  table.options.meta!.update(
                    row.original.key,
                    'actionStatus',
                    v,
                  )
                }
              />
            ),
          },
        ],
      },
      {
        id: 'results',
        header: 'Optimisation result',
        columns: [
          text('actionTaken', 'w-40'),
          {
            id: 'completionDate',
            header: 'Completed',
            meta: { width: 'w-28', title: 'Completion date' },
            cell: ({ row, table }) => (
              <DateCell
                row={row.original}
                today={table.options.meta!.today}
                gap={table.options.meta!.resultGapOf(row.original)}
                field="completionDate"
                number={table.options.meta!.numberOf(row.original.key)}
                onChange={(v) =>
                  table.options.meta!.update(
                    row.original.key,
                    'completionDate',
                    v,
                  )
                }
              />
            ),
          },
          rating('revisedSeverity'),
          rating('revisedOccurrence'),
          rating('revisedDetection'),
          {
            id: 'revisedAp',
            header: 'AP',
            meta: { width: 'w-12', title: 'Action Priority after the action' },
            cell: ({ row, table }) => {
              const ap = table.options.meta!.revisedApOf(row.original);
              return ap ? (
                <div className="px-1.5 pt-1.5">
                  <ApBadge ap={ap} />
                </div>
              ) : (
                <div className="text-muted-foreground px-1.5 pt-1.5 text-center text-sm">
                  {step6Empty(table.options.meta!.resultGapOf(row.original))}
                </div>
              );
            },
          },
        ],
      },
    ];
  }, []);

  const columnVisibility = useMemo<VisibilityState>(() => {
    const shownIds = STEP_VIEWS.find((v) => v.id === stepView)?.columns;
    if (!shownIds) return {};
    const keep = new Set(shownIds);
    const visibility: VisibilityState = {};
    for (const group of columns) {
      for (const column of 'columns' in group ? (group.columns ?? []) : []) {
        if (column.id) visibility[column.id] = keep.has(column.id);
      }
    }
    return visibility;
  }, [columns, stepView]);

  const table = useReactTable({
    data: visible,
    columns,
    state: { columnVisibility },
    getRowId: (row) => row.key,
    getCoreRowModel: getCoreRowModel(),
    meta: {
      update,
      apOf,
      revisedApOf,
      stepSixGapOf,
      resultGapOf,
      numberOf,
      today,
    },
  });
  const shown = table.getRowModel().rows;
  const tableWidth =
    ROW_NUMBER_PX +
    table
      .getVisibleLeafColumns()
      .reduce((sum, c) => sum + widthPx(c.columnDef.meta?.width), 0);

  return (
    <div className="mb-8 flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-2 left-2 h-4 w-4"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter rows"
            aria-label="Filter rows by text"
            className="h-8 w-56 pl-8 text-sm"
          />
        </div>
        <span className="text-muted-foreground text-xs" aria-hidden>
          Rows
        </span>
        <div
          role="group"
          aria-label="Filter by Action Priority"
          className="flex rounded-md border p-0.5"
        >
          {(['all', ...AP_ORDER] as const).map((ap) => (
            <button
              key={ap}
              type="button"
              aria-pressed={apFilter === ap}
              onClick={() => setApFilter(ap)}
              className={cn(
                'focus-visible:ring-ring h-7 rounded-sm px-2.5 text-xs font-medium tabular-nums focus-visible:ring-2 focus-visible:outline-none',
                apFilter === ap
                  ? 'bg-surface-sunken text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {ap === 'all'
                ? `All ${rows.length}`
                : `AP ${apLabel(ap)} ${counts[ap]}`}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={addRow}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden />
            Add row
          </Button>
          <Button
            size="sm"
            variant={dirty || saving ? 'outline' : 'default'}
            onClick={exportExcel}
            disabled={
              dirty || exporting || rows.length === 0 || problemRows > 0
            }
            title={
              dirty
                ? 'Save your changes before exporting'
                : problemRows > 0
                  ? 'Fix the flagged rows and save before exporting'
                  : 'Download the AIAG-VDA form as an Excel workbook'
            }
          >
            <Download className="mr-1.5 h-4 w-4" aria-hidden />
            {exporting ? 'Exporting...' : 'Export to Excel'}
          </Button>
          {dirty || saving ? (
            <Button
              size="sm"
              onClick={save}
              disabled={saving}
              title="Save (Ctrl+S)"
            >
              <Save className="mr-1.5 h-4 w-4" aria-hidden />
              {saving ? 'Saving...' : 'Save'}
            </Button>
          ) : (
            <span className="text-muted-foreground inline-flex h-8 items-center gap-1.5 px-1 text-sm">
              <Check className="h-4 w-4" aria-hidden />
              All changes saved
            </span>
          )}
        </div>
      </div>

      {/* Views of the columns sit with the table they change; row filters and actions stay above. */}
      <div className="-mb-1 flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground text-xs" aria-hidden>
          Columns
        </span>
        <div
          role="group"
          aria-label="Show AIAG-VDA steps"
          className="flex rounded-md border p-0.5"
        >
          {STEP_VIEWS.map((view) => (
            <button
              key={view.id}
              type="button"
              aria-pressed={stepView === view.id}
              onClick={() => setStepView(view.id)}
              className={cn(
                'focus-visible:ring-ring h-7 rounded-sm px-2.5 text-xs font-medium focus-visible:ring-2 focus-visible:outline-none',
                stepView === view.id
                  ? 'bg-surface-sunken text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {view.label}
            </button>
          ))}
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-pressed={wrap}
          onClick={() => setWrap((w) => !w)}
          className={cn('h-8 px-2 text-xs', wrap && 'bg-surface-sunken')}
          title="Show every line of the text cells"
        >
          <WrapText className="mr-1 h-3.5 w-3.5" aria-hidden />
          Wrap text
        </Button>
        {moreRight ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={scrollRight}
            className="h-8 gap-1 px-2 text-xs"
            title="Scroll the table to the next columns"
          >
            {hiddenColumns} more column{hiddenColumns === 1 ? '' : 's'}
            <ChevronRight className="h-3.5 w-3.5" aria-hidden />
          </Button>
        ) : null}
      </div>

      <div className="relative">
        {moreRight ? (
          // A shadow at the visible edge says the table scrolls on; it is
          // drawn over the cells, never as a fade of their text.
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-px right-px z-30 w-4 rounded-r-md shadow-[var(--qp-shadow-scroll-edge)]"
          />
        ) : null}
        <div
          ref={scrollRef}
          onScroll={updateMoreRight}
          data-wrap={wrap}
          className={cn(
            'group/grid',
            // Hand scrolling settles on column edges just after the sticky row
            // number and process step (2.5rem + 9rem, the w-10 and w-36 columns).
            // The scrollbar stays visible so the sideways scroll is obvious.
            'bg-surface snap-x snap-proximity scroll-pl-[11.5rem] overflow-x-scroll rounded-md border [scrollbar-width:thin]',
          )}
        >
          <table
            className="w-full table-fixed border-collapse text-sm"
            style={{ minWidth: tableWidth }}
          >
            {/* A fixed layout takes widths from the first row, here the step groups; the colgroup sets them per column. */}
            <colgroup>
              <col className="w-10" />
              {table.getVisibleLeafColumns().map((column) => (
                <col key={column.id} className={column.columnDef.meta?.width} />
              ))}
            </colgroup>
            <thead className="bg-surface-sunken">
              {table.getHeaderGroups().map((group, depth) => (
                <tr key={group.id} className="border-b">
                  {depth === 0 ? (
                    <th
                      scope="col"
                      rowSpan={2}
                      className={cn(
                        'text-muted-foreground bg-surface-sunken sticky left-0 z-20 w-10 px-2 text-right text-xs font-medium',
                        STICKY_EDGE,
                      )}
                    >
                      #
                    </th>
                  ) : null}
                  {group.headers.map((header) => {
                    const meta = header.column.columnDef.meta;
                    if (depth === 0) {
                      return (
                        <th
                          key={header.id}
                          scope="colgroup"
                          colSpan={header.colSpan}
                          title={
                            typeof header.column.columnDef.header === 'string'
                              ? header.column.columnDef.header
                              : undefined
                          }
                          className={cn(
                            'text-muted-foreground overflow-hidden border-r px-2 py-1.5 text-left text-xs font-medium text-ellipsis whitespace-nowrap last:border-r-0',
                            // The structure group holds only the frozen process step, so its name stays with it.
                            header.column.id === 'structure' &&
                              'bg-surface-sunken sticky left-10 z-20',
                          )}
                        >
                          {typeof header.column.columnDef.header === 'string' &&
                          header.colSpan === 1 &&
                          RATING_WIDTHS.has(
                            header.column
                              .getLeafColumns()
                              .find((c) => c.getIsVisible())?.columnDef.meta
                              ?.width ?? '',
                          ) ? (
                            // A group narrowed by the step view to one rating column is too
                            // narrow for its name: the leaf header (S) carries the column,
                            // the name stays for screen readers and in the title.
                            <span className="sr-only">
                              {header.column.columnDef.header}
                            </span>
                          ) : (
                            flexRender(
                              header.column.columnDef.header,
                              header.getContext(),
                            )
                          )}
                        </th>
                      );
                    }
                    const label = flexRender(
                      header.column.columnDef.header,
                      header.getContext(),
                    );
                    return (
                      <th
                        key={header.id}
                        scope="col"
                        title={meta?.title}
                        className={cn(
                          // Relative, so the visually hidden label of the last column stays inside the scroll area.
                          'text-muted-foreground relative px-2 py-2 text-left align-bottom text-xs font-medium',
                          meta?.width,
                          !meta?.sticky && 'snap-start',
                          startsGroup(header.column) && 'border-l',
                          meta?.sortKey &&
                            ['severity', 'occurrence', 'detection'].includes(
                              meta.sortKey,
                            ) &&
                            'text-center',
                          meta?.sticky &&
                            cn(
                              'bg-surface-sunken sticky left-10 z-20',
                              STICKY_EDGE,
                              STICKY_SHADOW,
                            ),
                        )}
                      >
                        {meta?.sortKey ? (
                          <SortButton
                            label={String(header.column.columnDef.header)}
                            sortKey={meta.sortKey}
                            sort={sort}
                            onSort={applySort}
                          />
                        ) : (
                          label
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody
              onFocus={(e) =>
                setPinnedKey(
                  (e.target as HTMLElement).closest<HTMLElement>('[data-row]')
                    ?.dataset.row ?? null,
                )
              }
              onBlur={(e) => {
                const next = (
                  e.relatedTarget as HTMLElement | null
                )?.closest<HTMLElement>('[data-row]');
                if (!next) setPinnedKey(null);
              }}
            >
              {shown.length === 0 ? (
                <tr>
                  <td
                    colSpan={table.getVisibleLeafColumns().length + 1}
                    className="text-muted-foreground px-4 py-10 text-center text-sm"
                  >
                    {rows.length === 0
                      ? 'This PFMEA has no rows. Add the first failure chain.'
                      : 'No row matches the filters.'}
                  </td>
                </tr>
              ) : (
                shown.map((row) => {
                  const ap = apOf(row.original);
                  const revised = revisedApOf(row.original);
                  const highRisk = isOpenHighRisk(ap, revised);
                  return (
                    <tr
                      key={row.id}
                      data-row={row.original.key}
                      className="group hover:bg-surface-sunken border-b align-top last:border-b-0"
                    >
                      <td
                        className={cn(
                          'text-muted-foreground bg-surface group-hover:bg-surface-sunken sticky left-0 z-10 px-2 pt-2 text-right text-xs tabular-nums',
                          STICKY_EDGE,
                        )}
                        title={
                          ap
                            ? `Action Priority ${apLabel(ap)}${revised && revised !== ap ? `, ${apLabel(revised)} after the action` : ''}`
                            : undefined
                        }
                      >
                        {highRisk ? (
                          <span
                            className={cn(
                              'absolute inset-y-0 left-0 w-1',
                              HIGH_RISK_MARKER,
                            )}
                            aria-hidden
                          />
                        ) : null}
                        {/* The row number gives way to the delete button under the mouse,
                          so the grid needs no extra column for it. It stays while a
                          cell of the row is edited, and on touch screens the button
                          sits below it. */}
                        <span className="group-hover:invisible group-has-[[data-row-delete]:focus-visible]:invisible pointer-coarse:group-hover:visible">
                          {numberOf(row.original.key)}
                        </span>
                        <button
                          type="button"
                          data-row-delete
                          onClick={() => remove(row.original.key)}
                          className="text-muted-foreground hover:text-danger focus-visible:text-danger focus-visible:ring-ring absolute top-1 right-1.5 flex h-7 w-7 items-center justify-center rounded-sm opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:outline-none pointer-coarse:top-7 pointer-coarse:opacity-100"
                          aria-label={`Delete row ${numberOf(row.original.key)}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </td>
                      {row.getVisibleCells().map((cell) => (
                        <td
                          key={cell.id}
                          className={cn(
                            'px-0.5 py-0.5 align-top',
                            startsGroup(cell.column) && 'border-l',
                            cell.column.columnDef.meta?.sticky &&
                              cn(
                                'bg-surface group-hover:bg-surface-sunken sticky left-10 z-10',
                                STICKY_EDGE,
                                STICKY_SHADOW,
                              ),
                          )}
                        >
                          {flexRender(
                            cell.column.columnDef.cell,
                            cell.getContext(),
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div
        className="flex min-h-6 flex-wrap items-center gap-x-4 gap-y-1 text-xs"
        aria-live="polite"
      >
        <span className="text-muted-foreground tabular-nums">
          {shown.length === rows.length
            ? `${rows.length} rows`
            : `${shown.length} of ${rows.length} rows shown`}
          {counts.pending > 0 ? `, ${counts.pending} without AP` : ''}
        </span>
        {highRiskRows > 0 ? (
          <span className="text-muted-foreground flex items-center gap-1.5">
            <span
              className={cn('h-3 w-1 rounded-sm', HIGH_RISK_MARKER)}
              aria-hidden
            />
            AP High, not yet lowered by an action
          </span>
        ) : null}
        {withoutAction > 0 ? (
          <span className="text-ap-high font-medium">
            {withoutAction} AP High row{withoutAction === 1 ? ' has' : 's have'}{' '}
            no optimisation action
          </span>
        ) : null}
        {problemRows > 0 && status.kind !== 'error' ? (
          <span className="text-warning font-medium">
            {problemRows} row{problemRows === 1 ? ' needs' : 's need'} attention
          </span>
        ) : null}
        {status.kind === 'error' ? (
          <span role="alert" className="text-danger font-medium">
            {status.message}
          </span>
        ) : status.kind === 'deleted' ? (
          <span>
            Row deleted.{' '}
            <button
              type="button"
              onClick={undoDelete}
              className="text-primary font-medium hover:underline focus-visible:underline focus-visible:outline-none"
            >
              Undo
            </button>
          </span>
        ) : dirty ? (
          <span className="text-muted-foreground">
            Unsaved changes. Ctrl+S saves.
          </span>
        ) : null}
        <span className="text-muted-foreground ml-auto">
          {apTable.statement}
        </span>
      </div>
    </div>
  );
}
