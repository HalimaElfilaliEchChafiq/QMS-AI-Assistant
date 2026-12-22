import { ISHIKAWA_CATEGORIES, ISHIKAWA_LABELS, type Ishikawa } from '@kit/quality/eight-d';

const WIDTH = 960;
const HEIGHT = 380;
const SPINE_Y = HEIGHT / 2;
const SPINE_START = 24;
const HEAD_X = 760;
const BONE_RISE = 140;
const MAX_CAUSE_CHARS = 34;

function shorten(text: string): string {
  return text.length > MAX_CAUSE_CHARS ? `${text.slice(0, MAX_CAUSE_CHARS - 3)}...` : text;
}

/**
 * Fishbone diagram rendered from the structured Ishikawa data: six bones
 * (three above, three below the spine), causes listed along each bone, the
 * effect in the head. Long causes are shortened here; the full text is in the
 * editor beside it and in the title of each cause.
 */
export function IshikawaDiagram({ data }: { data: Ishikawa }) {
  const top = ISHIKAWA_CATEGORIES.slice(0, 3);
  const bottom = ISHIKAWA_CATEGORIES.slice(3);
  const boneX = (i: number) => SPINE_START + 120 + i * 210;

  const bone = (category: (typeof ISHIKAWA_CATEGORIES)[number], i: number, above: boolean) => {
    const x = boneX(i);
    const tipY = above ? SPINE_Y - BONE_RISE : SPINE_Y + BONE_RISE;
    const tipX = x - 70;
    const causes = data.causes[category];
    return (
      <g key={category}>
        <line x1={tipX} y1={tipY} x2={x + 70} y2={SPINE_Y} className="stroke-border-strong" strokeWidth={1.5} />
        <text x={tipX} y={above ? tipY - 10 : tipY + 20} className="fill-foreground text-[13px] font-semibold">
          {ISHIKAWA_LABELS[category]}
        </text>
        {causes.length === 0 ? (
          <text x={tipX + 20} y={above ? tipY + 26 : tipY - 18} className="fill-muted-foreground text-[11px] italic">
            no cause listed
          </text>
        ) : (
          causes.map((cause, k) => {
            // Causes sit along the bone, from its tip towards the spine.
            const t = (k + 1) / (causes.length + 1);
            const cx = tipX + t * 140;
            const cy = tipY + t * (SPINE_Y - tipY);
            return (
              <g key={k}>
                <line x1={cx} y1={cy} x2={cx + 18} y2={cy} className="stroke-border-strong" strokeWidth={1} />
                <text x={cx + 22} y={cy + 4} className="fill-foreground text-[11px]">
                  <title>{cause}</title>
                  {shorten(cause)}
                </text>
              </g>
            );
          })
        )}
      </g>
    );
  };

  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-labelledby="ishikawa-title" className="mx-auto h-auto w-full max-w-5xl">
      <title id="ishikawa-title">{`Ishikawa diagram for: ${data.effect}`}</title>
      <line x1={SPINE_START} y1={SPINE_Y} x2={HEAD_X} y2={SPINE_Y} className="stroke-foreground" strokeWidth={2} />
      <polygon points={`${HEAD_X},${SPINE_Y - 6} ${HEAD_X + 10},${SPINE_Y} ${HEAD_X},${SPINE_Y + 6}`} className="fill-foreground" />
      <foreignObject x={HEAD_X + 16} y={SPINE_Y - 44} width={WIDTH - HEAD_X - 20} height={88}>
        <div className="border-foreground bg-surface flex h-full items-center rounded-sm border-2 px-2 text-xs leading-snug font-semibold">{data.effect}</div>
      </foreignObject>
      {top.map((c, i) => bone(c, i, true))}
      {bottom.map((c, i) => bone(c, i, false))}
    </svg>
  );
}
