import { useState } from 'react';

import type { Story } from '@ladle/react';

import type { Ishikawa } from '@kit/quality/eight-d';
import { Skeleton } from '@kit/ui/skeleton';

import { IshikawaDiagram } from '~/home/8d/_components/ishikawa-diagram';

import { ApBadge } from './ap-badge';
import { StatusPill } from './pills';
import {
  DataTable,
  HeadRow,
  type SortDirection,
  SortTh,
  SpanRow,
  Td,
  Th,
  Tr,
} from './table';

/** Tables and diagrams with demo data, in their loaded, empty and loading states. */
export default { title: 'Records' };

const ACTIONS = [
  {
    ap: 'H',
    action: 'Poka-yoke fixture for O-ring presence',
    owner: 'Priya Nair',
    due: '3 Jan 2027',
  },
  {
    ap: 'M',
    action: 'Daily refractometer reading on coolant',
    owner: 'Jonas Weber',
    due: '20 Dec 2026',
  },
  {
    ap: 'L',
    action: 'Visual standard for burr acceptance',
    owner: 'Lena Brandt',
    due: '5 Feb 2027',
  },
] as const;

function ActionsTable({ state }: { state: 'loaded' | 'empty' | 'loading' }) {
  const [direction, setDirection] = useState<SortDirection>('asc');
  const rows = direction === 'desc' ? [...ACTIONS].reverse() : ACTIONS;
  return (
    <section
      className="bg-surface max-w-3xl rounded-md border"
      aria-label="Open actions"
    >
      <DataTable>
        <HeadRow>
          <SortTh
            label="AP"
            direction={direction}
            onSort={() => setDirection((d) => (d === 'asc' ? 'desc' : 'asc'))}
            className="w-16"
          />
          <Th>Action</Th>
          <Th>Owner</Th>
          <Th align="right">Due</Th>
          <Th>Status</Th>
        </HeadRow>
        <tbody>
          {state === 'loading' ? (
            <SpanRow colSpan={5}>
              <div
                className="grid gap-2"
                role="status"
                aria-busy="true"
                aria-label="Loading the actions"
              >
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-6 w-full" />
                ))}
              </div>
            </SpanRow>
          ) : state === 'empty' ? (
            <SpanRow colSpan={5}>
              <p className="text-muted-foreground text-sm">
                No open action. Actions appear here when a PFMEA row or an 8D
                plans one.
              </p>
            </SpanRow>
          ) : (
            rows.map((row) => (
              <Tr key={row.action}>
                <Td>
                  <ApBadge ap={row.ap} />
                </Td>
                <Td>{row.action}</Td>
                <Td className="whitespace-nowrap">{row.owner}</Td>
                <Td align="right" className="whitespace-nowrap tabular-nums">
                  {row.due}
                </Td>
                <Td>
                  <StatusPill tone="neutral">Open</StatusPill>
                </Td>
              </Tr>
            ))
          )}
        </tbody>
      </DataTable>
    </section>
  );
}

export const TableLoaded: Story = () => <ActionsTable state="loaded" />;
export const TableEmpty: Story = () => <ActionsTable state="empty" />;
export const TableLoading: Story = () => <ActionsTable state="loading" />;

const FISHBONE: Ishikawa = {
  effect: 'Housing leaks at the customer',
  causes: {
    man: ['New operator on night shift'],
    machine: ['Worn O-ring insertion tool'],
    method: ['No tool-life counter for insertion tools'],
    material: ['O-ring hardness at the low end of the tolerance'],
    measurement: [
      'No master-part check',
      'Leak-test limit copied from another variant',
    ],
    environment: [],
  },
};

export const IshikawaFilled: Story = () => (
  <div className="bg-surface overflow-x-auto rounded-md border p-4">
    <IshikawaDiagram data={FISHBONE} />
  </div>
);

export const IshikawaEmpty: Story = () => (
  <div className="bg-surface overflow-x-auto rounded-md border p-4">
    <IshikawaDiagram
      data={{
        effect: 'Burr on bracket mounting hole',
        causes: {
          man: [],
          machine: [],
          method: [],
          material: [],
          measurement: [],
          environment: [],
        },
      }}
    />
  </div>
);
