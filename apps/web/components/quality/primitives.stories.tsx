import { useState } from 'react';

import type { Story } from '@ladle/react';
import { Download, Plus } from 'lucide-react';

import { Button } from '@kit/ui/button';
import { Skeleton } from '@kit/ui/skeleton';

import { ApBadge } from './ap-badge';
import { FilterBar, FilterSummary, SearchField } from './filter-bar';
import { Panel, PanelEmpty } from './panel';
import { LevelPill, StatusPill, type StatusTone, Tag } from './pills';
import { Segmented } from './segmented';

/**
 * Shared primitives in every state the screens use (docs/DESIGN.md,
 * "Component workshop"). Hover and focus are reached with the pointer and the
 * Tab key; the states that need data are separate stories.
 */
export default { title: 'Primitives' };

const VARIANTS = ['default', 'outline', 'secondary', 'ghost', 'link'] as const;

export const Buttons: Story = () => (
  <div className="grid gap-4">
    {[false, true].map((disabled) => (
      <div key={String(disabled)} className="flex flex-wrap items-center gap-3">
        <span className="text-muted-foreground w-20 text-xs">
          {disabled ? 'Disabled' : 'Enabled'}
        </span>
        {VARIANTS.map((variant) => (
          <Button key={variant} variant={variant} disabled={disabled}>
            {variant === 'default'
              ? 'Export to Excel'
              : `${variant[0]!.toUpperCase()}${variant.slice(1)} action`}
          </Button>
        ))}
        <Button disabled={disabled}>
          <Download className="mr-1.5 h-4 w-4" aria-hidden />
          With icon
        </Button>
        <Button
          variant="outline"
          size="icon"
          disabled={disabled}
          aria-label="Add row"
        >
          <Plus className="h-4 w-4" aria-hidden />
        </Button>
      </div>
    ))}
  </div>
);

const TONES: StatusTone[] = ['neutral', 'info', 'success', 'warning', 'danger'];
const TONE_EXAMPLE: Record<StatusTone, string> = {
  neutral: 'Open',
  info: 'Implementation pending',
  success: 'Completed',
  warning: 'Decision pending',
  danger: 'Invalid report data',
};

export const StatusPills: Story = () => (
  <div className="flex flex-wrap gap-2">
    {TONES.map((tone) => (
      <StatusPill key={tone} tone={tone}>
        {TONE_EXAMPLE[tone]}
      </StatusPill>
    ))}
  </div>
);

export const ActionPriority: Story = () => (
  <div className="flex items-center gap-2">
    <ApBadge ap="H" />
    <ApBadge ap="M" />
    <ApBadge ap="L" />
  </div>
);

export const LevelsAndTags: Story = () => (
  <div className="flex flex-wrap items-center gap-2">
    <LevelPill level="low" />
    <LevelPill level="medium" />
    <LevelPill level="high" />
    <LevelPill level="high" suffix="risk" />
    <Tag>Procedure</Tag>
    <Tag>Work instruction</Tag>
  </div>
);

export const FilterBarStates: Story = () => {
  const [query, setQuery] = useState('');
  const [state, setState] = useState<'all' | 'open' | 'closed'>('open');
  return (
    <div className="grid gap-6">
      <FilterBar>
        <SearchField
          label="Search 8D reports"
          placeholder="Search 8D, customer, part or owner"
          value={query}
          onChange={setQuery}
        />
        <Segmented
          label="State"
          value={state}
          onChange={setState}
          options={[
            { value: 'all', label: 'All 5' },
            { value: 'open', label: 'Open 3' },
            { value: 'closed', label: 'Closed 2' },
          ]}
        />
        <FilterSummary>5 reports · 3 open · oldest 16 d</FilterSummary>
      </FilterBar>
      <FilterBar>
        <SearchField
          label="Search documents"
          placeholder="Search by title or reference"
          value="calibration of monitoring and measuring equipment, revision C"
          onChange={() => undefined}
        />
        <FilterSummary>0 of 22 documents</FilterSummary>
      </FilterBar>
    </div>
  );
};

export const Panels: Story = () => (
  <div className="grid max-w-3xl gap-4">
    <Panel
      title="Customer complaints"
      description="Open first, then the most recently received."
      href="/home/8d"
      hrefLabel="All 8D reports"
    >
      <ul className="divide-y">
        {[
          'Burr on bracket mounting hole',
          'Housing leak at end-of-line test',
        ].map((title) => (
          <li key={title} className="px-4 py-2.5">
            {title}
          </li>
        ))}
      </ul>
    </Panel>
    <Panel
      title="Document reviews due"
      description="Overdue and due within 30 days"
    >
      <PanelEmpty>No document review is due in the next 30 days.</PanelEmpty>
    </Panel>
    <Panel title="Open actions" description="Loading">
      <div
        className="grid gap-2 p-4"
        role="status"
        aria-busy="true"
        aria-label="Loading"
      >
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-6 w-full" />
        ))}
      </div>
    </Panel>
    <Panel title="Open actions">
      <div
        role="alert"
        className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
      >
        <span className="text-danger">
          Could not load the actions. Check that the database is running.
        </span>
        <Button size="sm" variant="outline">
          Retry
        </Button>
      </div>
    </Panel>
  </div>
);
