import {
  ISHIKAWA_CATEGORIES,
  ISHIKAWA_LABELS,
  type Ishikawa,
} from '@kit/quality/eight-d';

import { wrapCause } from '~/lib/ishikawa';

const WIDTH = 1200;
const HEIGHT = 420;
const SPINE_Y = HEIGHT / 2;
const SPINE_START = 16;
const HEAD_X = 960;
const HEAD_WIDTH = WIDTH - HEAD_X - 24;
/** Vertical and horizontal reach of a bone from the spine to its tip. */
const BONE_RISE = 170;
const BONE_RUN = 110;
const BONE_SPACING = 300;
const LINE_HEIGHT = 13;

/**
 * Fishbone diagram rendered from the structured Ishikawa data: six bones
 * (three above, three below the spine), causes listed along each bone, the
 * effect in the head. Causes wrap onto two lines; the full text is in the
 * editor below and in the title of each cause.
 */
export function IshikawaDiagram({ data }: { data: Ishikawa }) {
  const top = ISHIKAWA_CATEGORIES.slice(0, 3);
  const bottom = ISHIKAWA_CATEGORIES.slice(3);
  // Bones meet the spine at evenly spaced points left of the head.
  const joinX = (i: number) => HEAD_X - 60 - (2 - i) * BONE_SPACING;

  const bone = (
    category: (typeof ISHIKAWA_CATEGORIES)[number],
    i: number,
    above: boolean,
  ) => {
    const x = joinX(i);
    const tipY = above ? SPINE_Y - BONE_RISE : SPINE_Y + BONE_RISE;
    const tipX = x - BONE_RUN;
    const causes = data.causes[category];
    return (
      <g key={category}>
        <line
          x1={tipX}
          y1={tipY}
          x2={x}
          y2={SPINE_Y}
          className="stroke-border-strong"
          strokeWidth={1.5}
        />
        <text
          x={tipX}
          y={above ? tipY - 12 : tipY + 22}
          textAnchor="middle"
          className="fill-foreground text-[13px] font-semibold"
        >
          {ISHIKAWA_LABELS[category]}
          {causes.length === 0 ? (
            <tspan className="fill-muted-foreground text-[11px] font-normal">
              {' '}
              (none listed)
            </tspan>
          ) : null}
        </text>
        {causes.map((cause, k) => {
          // Causes sit along the bone, from its tip towards the spine.
          const t = (k + 0.7) / (causes.length + 0.4);
          const cx = tipX + t * BONE_RUN;
          const cy = tipY + t * (SPINE_Y - tipY);
          const lines = wrapCause(cause);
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
                y={cy + 4 - ((lines.length - 1) * LINE_HEIGHT) / 2}
                className="fill-foreground text-[11px]"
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
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-labelledby="ishikawa-title"
      className="h-auto w-full"
    >
      <title id="ishikawa-title">{`Ishikawa diagram for: ${data.effect}`}</title>
      <line
        x1={SPINE_START}
        y1={SPINE_Y}
        x2={HEAD_X}
        y2={SPINE_Y}
        className="stroke-foreground"
        strokeWidth={2}
      />
      <polygon
        points={`${HEAD_X},${SPINE_Y - 6} ${HEAD_X + 10},${SPINE_Y} ${HEAD_X},${SPINE_Y + 6}`}
        className="fill-foreground"
      />
      <foreignObject
        x={HEAD_X + 16}
        y={SPINE_Y - 48}
        width={HEAD_WIDTH}
        height={96}
      >
        <div className="border-foreground bg-surface flex h-full items-center rounded-sm border-2 px-3 text-sm leading-snug font-semibold">
          {data.effect}
        </div>
      </foreignObject>
      {top.map((c, i) => bone(c, i, true))}
      {bottom.map((c, i) => bone(c, i, false))}
    </svg>
  );
}
