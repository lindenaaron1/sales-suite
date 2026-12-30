import { useRef, useState, type PointerEvent } from 'react';
import { ButtonIcon, Combobox, GaugeChart, Icon, InlineAlert, Portal, Spinner, threeRanges } from '../../../ui';
import type { PageCheck } from '../../api/client';

export interface AnalyzeWindowProps {
  readonly check: PageCheck | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
  /** Selects the component a card or a row is about. */
  readonly onSelect: (identifier: string) => void;
}

const seconds = (n: number): string => `${n.toFixed(1)} s`;
type Sorting = 'slowest' | 'name';

/** "Page Analysis": floats over the canvas, so the page can be changed beside it. */
export function AnalyzeWindow({ check, loading, error, onClose, onSelect }: AnalyzeWindowProps) {
  const [size, setSize] = useState<'normal' | 'small' | 'large'>('normal');
  const [at, setAt] = useState({ x: 0, y: 0 });
  const [sorting, setSorting] = useState<Sorting>('slowest');
  const from = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const onDown = (e: PointerEvent<HTMLElement>): void => {
    if (size === 'large' || (e.target as Element).closest('button')) return;
    from.current = { x: e.clientX - at.x, y: e.clientY - at.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const rows = [...(check?.breakdown ?? [])].sort((a, b) => (sorting === 'name' ? a.label.localeCompare(b.label) : b.seconds - a.seconds));
  return (
    <Portal>
      <section className={`lb-analysis lb-analysis_${size}`} role="dialog" aria-label="Page Analysis" style={size === 'large' ? undefined : { transform: `translate(${at.x}px, ${at.y}px)` }}>
        <header onPointerDown={onDown} onPointerMove={(e) => { if (from.current) setAt({ x: e.clientX - from.current.x, y: e.clientY - from.current.y }); }} onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }}>
          <Icon name="standard:lightning_component" size="small" className="lb-bolt" />
          <h2>Page Analysis</h2>
          <ButtonIcon icon="utility:minimize_window" label={size === 'small' ? 'Restore window' : 'Minimize'} onClick={() => setSize(size === 'small' ? 'normal' : 'small')} />
          <ButtonIcon icon={size === 'large' ? 'utility:contract_alt' : 'utility:expand_alt'} label={size === 'large' ? 'Restore window' : 'Maximize'} onClick={() => setSize(size === 'large' ? 'normal' : 'large')} />
          <ButtonIcon icon="utility:close" label="Close" onClick={onClose} />
        </header>
        {size === 'small' ? null : (
          <div className="lb-analysis-body">
            {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
            {loading && !check ? <Spinner label="Analyzing the page" /> : null}
            {check ? (
              <>
                <h3 className="lb-heading lb-analysis-title">Page Performance (Desktop): <span className={`lb-rating lb-rating_${check.rating.toLowerCase()}`}>{check.rating}</span></h3>
                <section className="lb-general">
                  <h4>General</h4>
                  <GaugeChart value={check.seconds} max={8} ranges={[...threeRanges(3, 5, 8)].map((r, i, all) => ({ ...r, color: all[2 - i]!.color }))} valueLabel="Predicted Page Load Time" format={(n) => String(n)} formatFull={(n) => `${n} seconds`} height={170} />
                  <p><strong>Predicted Page Load Time: {check.seconds.toFixed(1)} seconds</strong></p>
                  <p className="lb-weak">A rough time, counted from {check.components} components, {check.dataComponents} that read data, and {check.fields} fields.</p>
                </section>
                <h3 className="lb-heading">Recommendations</h3>
                {check.recommendations.map((r) => (
                  <article key={`${r.title} ${r.identifier}`} className="lb-advice"><h4>{r.title}</h4><p>{r.text}</p>{r.identifier ? <button type="button" className="slds-button" onClick={() => onSelect(r.identifier!)}>Show on the page</button> : null}</article>
                ))}
                {check.recommendations.length === 0 ? <p>There is nothing to improve on this page.</p> : null}
                <h3 className="lb-heading">Performance Breakdown by Component</h3>
                <Combobox label="Sort by" options={[{ value: 'slowest', label: 'Load Time' }, { value: 'name', label: 'Component Name' }]} value={sorting} onChange={(v) => v && setSorting(v as Sorting)} />
                <table className="lb-table">
                  <thead><tr><th scope="col">Component</th><th scope="col">Load Time</th><th scope="col">Share</th></tr></thead>
                  <tbody>{rows.map((r) => <tr key={r.identifier}><th scope="row"><button type="button" className="slds-button" onClick={() => onSelect(r.identifier)}>{r.label}</button></th><td>{seconds(r.seconds)}</td><td>{Math.round(r.share * 100)}%</td></tr>)}</tbody>
                </table>
              </>
            ) : null}
          </div>
        )}
      </section>
    </Portal>
  );
}
