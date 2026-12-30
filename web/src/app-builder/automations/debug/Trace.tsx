import { Icon, InlineAlert } from '../../../ui';
import { useEditor } from '../editor/context';
import type { DebugResult, TraceStep } from '../flow';
import { findElement } from '../model/body';
import { toolOf } from '../model/kinds';

interface TraceProps { readonly steps: readonly TraceStep[]; readonly onShow: (name: string) => void }
/** The log of a run, one box for each element it went through. */
export function Trace({ steps, onShow }: TraceProps) {
  const { body, name } = useEditor();
  if (!steps.length) return null;
  return (
    <ol className="fb-trace" aria-label="Debug details">
      {steps.map((s, i) => {
        const element = s.flow === name ? findElement(body, s.element) : undefined;
        const known = element !== undefined || (s.element === '$start' && s.flow === name);
        const title = <><Icon name={s.failed ? 'utility:error' : element ? toolOf(element.kind, element.node).icon : 'utility:flow'} size="x-small" className={s.failed ? 'fb-bad' : undefined} /><strong>{s.label}</strong><span className="lb-weak">{s.kind}{s.flow === name ? '' : ` in ${s.flow}`}</span></>;
        return (
          <li key={i} className={s.failed ? 'fb-step fb-step_failed' : 'fb-step'}>
            {known ? <button type="button" className="fb-step-title" onClick={() => onShow(s.element)}>{title}</button> : <div className="fb-step-title">{title}</div>}
            {s.lines.length ? <ul>{s.lines.map((l, n) => <li key={n}>{l}</li>)}</ul> : null}
          </li>
        );
      })}
    </ol>
  );
}

const STATUS: Readonly<Record<DebugResult['status'], { readonly variant: 'success' | 'error' | 'warning' | 'info'; readonly text: string }>> = {
  finished: { variant: 'success', text: 'The automation finished.' }, failed: { variant: 'error', text: 'The automation failed.' },
  waiting: { variant: 'info', text: 'The automation is waiting. After the wait it goes on by itself.' }, notEntered: { variant: 'warning', text: 'The automation did not run, because the record does not meet the entry conditions.' },
};
const shown = (value: unknown): string => (value === null || value === undefined ? 'blank' : typeof value === 'object' ? JSON.stringify(value) : String(value));

export function Result({ result, rollback, onShow }: { readonly result: DebugResult; readonly rollback: boolean; readonly onShow: (name: string) => void }) {
  const { scope } = useEditor();
  const status = STATUS[result.status];
  const outputs = Object.entries(result.outputs);
  const count = result.changed.length;
  // The log's last box already says why.
  const said = result.message !== null && result.message !== undefined && (result.trace.at(-1)?.lines.includes(result.message) ?? false);
  return (
    <div className="fb-result">
      <InlineAlert variant={status.variant}>{status.text}{result.message && !said ? ` ${result.message}` : ''}</InlineAlert>
      <Trace steps={result.trace} onShow={onShow} />
      {outputs.length ? <><h4>Output Variables</h4><dl className="fb-facts">{outputs.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{shown(v)}</dd></div>)}</dl></> : null}
      {count ? <p>{count} {count === 1 ? 'record' : 'records'} changed ({[...new Set(result.changed.map((c) => scope.objectLabel(c.object)))].join(', ')}). {rollback ? 'Every change was rolled back.' : 'The changes were kept.'}</p> : null}
    </div>
  );
}
