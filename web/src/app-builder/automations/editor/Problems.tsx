import { Icon, InlineAlert, Panel, Spinner } from '../../../ui';
import type { DesignProblem } from '../../engine';
import { Fold } from '../toolbox/Fold';
import { useEditor } from './context';
import type { Check } from './useFlowSave';

export interface ProblemsProps {
  readonly check: Check;
  readonly ownerOf: (at: string | null) => string | null;
  readonly onShow: (name: string) => void;
  readonly onClose: () => void;
}
/** "Errors and Warnings": what the server says about the flow as it is on the canvas. */
export function Problems({ check: { problems, loading, error }, ownerOf, onShow, onClose }: ProblemsProps) {
  const { scope } = useEditor();
  const errors = problems.filter((p) => p.severity === 'error');
  const warnings = problems.filter((p) => p.severity !== 'error');
  const list = (some: readonly DesignProblem[], icon: 'utility:error' | 'utility:warning') => (
    <ul className="fb-problems">{some.map((p) => {
      const owner = ownerOf(p.at);
      const at = p.at === '$start' ? 'Start' : p.at === null ? null : scope.labelFor(p.at);
      const words = <><strong>{at ?? 'Automation'}</strong><span>{p.message}</span></>;
      return <li key={`${p.at} ${p.message}`}><Icon name={icon} size="x-small" className={icon === 'utility:error' ? 'fb-bad' : 'fb-warn'} />{owner ? <button type="button" onClick={() => onShow(owner)}>{words}</button> : <div>{words}</div>}</li>;
    })}</ul>
  );
  return (
    <Panel side="left" width={320} title="Errors and Warnings" onClose={onClose}>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      {loading && !problems.length ? <Spinner size="small" /> : null}
      {errors.length ? <Fold title={`Errors (${errors.length})`}><p className="lb-weak">You can save the automation, but fix these before you activate it.</p>{list(errors, 'utility:error')}</Fold> : null}
      {warnings.length ? <Fold title={`Warnings (${warnings.length})`}>{list(warnings, 'utility:warning')}</Fold> : null}
      {!loading && !error && !problems.length ? <p className="fb-good">There are no errors or warnings.</p> : null}
    </Panel>
  );
}
