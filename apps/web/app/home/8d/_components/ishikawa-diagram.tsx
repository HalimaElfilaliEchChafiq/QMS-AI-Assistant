import { useId } from 'react';

import {
  ISHIKAWA_CATEGORIES,
  ISHIKAWA_LABELS,
  type Ishikawa,
} from '@kit/quality/eight-d';
import { cn } from '@kit/ui/utils';

import { boneRise, causeMark, wrapCause } from '~/lib/ishikawa';

const WIDTH = 1200;
const SPINE_START = 16;
const HEAD_X = 1040;
/** Where the rightmost bones meet the spine; the head sits further right so their causes clear it. */
const BONES_RIGHT = 900;
const HEAD_WIDTH = WIDTH - HEAD_X - 24;
/** Horizontal reach of a bone from the spine to its tip, and the gap between bones. */
const BONE_RUN = 110;
const BONE_SPACING = 320;
/** Room above and below the bone tips for the category labels. */
const LABEL_MARGIN = 48;
const LINE_HEIGHT = 16;
/** Narrow enough that 13 px text stops at least 20 px short of the next bone's tip. */
const CAUSE_CHARS_PER_LINE = 24;
/** Fewest characters per line on the bone nearest the head before it wraps further. */
const MIN_CHARS_PER_LINE = 12;
/** Approximate advance of one 13 px character, for fitting text before the head. */
const CHAR_WIDTH = 7.2;
const CAUSE_MAX_LINES = 3;
/** Space between the arrowhead and the effect box. */
const HEAD_GAP = 8;

/**
 * Fishbone diagram rendered from the structured Ishikawa data: six bones
 * (three above, three below the spine), causes listed along each bone, the
 * effect in the head. Causes wrap onto up to three lines; the full text is in the
 * editor below and in the title of each cause. Drawn at its native size
 * (one unit per CSS pixel) so text stays legible; narrow screens scroll it.
 */
export function IshikawaDiagram({ data }: { data: Ishikawa }) {
  // Unique per diagram, so two diagrams on one page do not share a title id.
  const titleId = useId();
  const rise = boneRise(data);
  const height = 2 * (rise + LABEL_MARGIN);
  const spineY = height / 2;
  const top = ISHIKAWA_CATEGORIES.slice(0, 3);
  const bottom = ISHIKAWA_CATEGORIES.slice(3);
  // Bones meet the spine at evenly spaced points left of the head.
  const joinX = (i: number) => BONES_RIGHT - (2 - i) * BONE_SPACING;

  const bone = (
    category: (typeof ISHIKAWA_CATEGORIES)[number],
    i: number,
    above: boolean,
  ) => {
    const x = joinX(i);
    const tipY = above ? spineY - rise : spineY + rise;
    const tipX = x - BONE_RUN;
    const causes = data.causes[category];
    return (
      <g key={category}>
        <line
          x1={tipX}
          y1={tipY}
          x2={x}
          y2={spineY}
          // An empty category keeps a solid bone in the muted colour; its label says "(none listed)".
          className={
            causes.length
              ? 'stroke-border-strong'
              : 'stroke-muted-foreground/40'
          }
          strokeWidth={1}
        />
        <text
          x={tipX}
          y={above ? tipY - 12 : tipY + 22}
          textAnchor="middle"
          className={cn(
            'text-sm font-semibold',
            causes.length ? 'fill-foreground' : 'fill-muted-foreground',
          )}
        >
          {ISHIKAWA_LABELS[category]}
          {causes.length === 0 ? (
            <tspan className="fill-muted-foreground text-[13px] font-normal">
              {' '}
              (none listed)
            </tspan>
          ) : null}
        </text>
        {causes.map((cause, k) => {
          // Causes sit along the bone, from its tip towards the spine.
          const t = (k + 0.7) / (causes.length + 0.4);
          const cx = tipX + t * BONE_RUN;
          const cy = tipY + t * (spineY - tipY);
          // On the bone nearest the head, lines end before the effect box.
          const room = HEAD_X + 8 - (cx + 20);
          const perLine =
            i === 2
              ? Math.max(
                  MIN_CHARS_PER_LINE,
                  Math.min(CAUSE_CHARS_PER_LINE, Math.floor(room / CHAR_WIDTH)),
                )
              : CAUSE_CHARS_PER_LINE;
          const lines = wrapCause(cause, perLine, CAUSE_MAX_LINES);
          const mark = causeMark(cause);
          const ruledOut = mark === 'ruled-out';
          const root = mark === 'root';
          return (
            <g key={k}>
              <line
                x1={cx}
                y1={cy}
                x2={cx + 16}
                y2={cy}
                className="stroke-border-strong"
                strokeWidth={1}
              />
              <text
                x={cx + 20}
                // A bone leans right as it nears the spine from above and left
                // from below, so wrapped lines grow away from it: upwards on
                // the top bones, downwards on the bottom ones.
                y={cy + 4 - (above ? (lines.length - 1) * LINE_HEIGHT : 0)}
                // A ruled-out cause stays on the diagram, muted, so the analysis shows what was checked.
                // A verified root cause is set in semibold, as the 5-Why's last step.
                className={cn(
                  'text-[13px]',
                  ruledOut ? 'fill-muted-foreground italic' : 'fill-foreground',
                  root && 'font-semibold',
                )}
              >
                <title>{cause}</title>
                {lines.map((line, n) => (
                  <tspan key={n} x={cx + 20} dy={n === 0 ? 0 : LINE_HEIGHT}>
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          );
        })}
      </g>
    );
  };

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${height}`}
      width={WIDTH}
      height={height}
      role="img"
      aria-labelledby={titleId}
      className="max-w-none"
    >
      <title id={titleId}>{`Ishikawa diagram for: ${data.effect}`}</title>
      <line
        x1={SPINE_START}
        y1={spineY}
        x2={HEAD_X}
        y2={spineY}
        className="stroke-foreground"
        strokeWidth={1.5}
      />
      <polygon
        points={`${HEAD_X},${spineY - 5} ${HEAD_X + 8},${spineY} ${HEAD_X},${spineY + 5}`}
        className="fill-foreground"
      />
      <foreignObject
        x={HEAD_X + 8 + HEAD_GAP}
        y={spineY - 48}
        width={HEAD_WIDTH}
        height={96}
      >
        {/* A long effect is clamped to the box and shown in full on hover; the SVG title carries it for screen readers. */}
        <div
          className="border-foreground bg-surface text-foreground flex h-full items-center justify-center rounded-sm border-[1.5px] px-3 text-center text-base leading-snug font-semibold"
          title={data.effect}
        >
          <span className="line-clamp-4">{data.effect}</span>
        </div>
      </foreignObject>
      {top.map((c, i) => bone(c, i, true))}
      {bottom.map((c, i) => bone(c, i, false))}
    </svg>
  );
}
