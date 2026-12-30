import { cx, HelpText } from '../../ui';
import { fillIn } from '../../../../packages/platform/src/page-engine/index.js';
import { useText } from '../api/context';
import { METRICS, type Metric } from './use-view';

/** The name of a tile, which the Builder keeps under Texts. */
export const metricLabel = (text: (name: string) => string, metric: Metric, plural: string): string => fillIn(text(`Tile_${metric}`), { object: plural });
const helpOf = (metric: Metric, plural: string, idleDays: number): string => ({
  total: `All ${plural} that match your filters.`, noActivity: `${plural} without any past activity.`, idle: `${plural} without an activity in the last ${idleDays === 1 ? 'day' : `${idleDays} days`}.`, noUpcoming: `${plural} with nothing planned from today on.`,
  overdue: `${plural} with an activity past its due date.`, dueToday: `${plural} with an activity due today.`, upcoming: `${plural} with an activity after today.`,
})[metric];

export interface TilesProps { readonly plural: string; readonly idleDays: number; readonly counts: Readonly<Record<Metric, number>> | null; readonly value: Metric; readonly onChange: (metric: Metric) => void }
export function Tiles({ plural, idleDays, counts, value, onChange }: TilesProps) {
  const text = useText();
  return (
    <div className="dl-metrics" role="group" aria-label="Activity metrics">
      {METRICS.map((m) => (
        <div key={m} className={cx('dl-metric', m === value && 'dl-metric_on')}>
          <button type="button" aria-pressed={m === value} onClick={() => onChange(m)}><span>{metricLabel(text, m, plural)}</span><b>{counts ? counts[m].toLocaleString('en-US') : '-'}</b></button>
          <HelpText text={helpOf(m, plural, idleDays)} />
        </div>
      ))}
    </div>
  );
}
