import { Button, ButtonIcon, InlineAlert, Spinner, useToast } from '../../../ui';
import { useRequest } from '../../designs/windows';
import { useApi, useLoad, useMoment, usePersonName } from '../../frame/context';
import { useGo } from '../../frame/leave';
import { pathTo } from '../../frame/routes';
import type { TriggeredFlow } from '../flow';
import { orderText } from './Column';

interface FlowDetailsProps {
  readonly flow: TriggeredFlow;
  readonly disabled: boolean;
  readonly onClose: () => void;
  readonly onChanged: () => void;
}
/** The panel at the right: what the flow is, and its versions. */
export function FlowDetails({ flow, disabled, onClose, onChanged }: FlowDetailsProps) {
  const api = useApi();
  const go = useGo();
  const toast = useToast();
  const person = usePersonName();
  const moment = useMoment();
  const ref = { kind: 'flow', name: flow.name } as const;
  const versions = useLoad(`versions flow ${flow.name} ${flow.newestVersion}`, () => api.versions(ref));
  const { busy, error, run } = useRequest();
  const activate = (version: number | null): void => void run(async () => {
    await api.activate(ref, { version });
    toast({ variant: 'success', title: version === null ? `"${flow.label}" was deactivated.` : `Version ${version} of "${flow.label}" is active.` });
    onChanged();
  });
  const open = (version: number): void => go(`${pathTo('automations', flow.name)}${version === flow.newestVersion ? '' : `?version=${version}`}`);
  const fact = (label: string, value: string) => <div><dt>{label}</dt><dd>{value}</dd></div>;
  return (
    <aside className="fb-order-details" aria-label="Automation Details">
      <header><h2>Automation Details</h2><ButtonIcon icon="utility:close" label="Close" onClick={onClose} /></header>
      <dl className="fb-facts">
        {fact('Automation Label', flow.label)}{fact('Automation API Name', flow.name)}{fact('Version Number', String(flow.version))}{fact('Status', flow.active ? 'Active' : 'Inactive')}{fact('Trigger Order', flow.order === null ? 'None' : String(flow.order))}
        {flow.description ? fact('Description', flow.description) : null}{fact('Last Modified', `${person(flow.updatedBy)}, ${moment(flow.updatedAt)}`)}
      </dl>
      {flow.locked ? <InlineAlert variant="info">{flow.locked} Its place can't be changed ({orderText(flow.order)}).</InlineAlert> : null}
      {error ?? versions.error ? <InlineAlert variant="error">{error ?? versions.error}</InlineAlert> : null}
      <h3>Versions</h3>
      {versions.data ? (
        <ul className="fb-order-versions">
          {[...versions.data].sort((a, b) => b.version - a.version).map((v) => {
            const on = flow.active && v.version === flow.version;
            return (
              <li key={v.version}>
                <div><strong>Version {v.version}{on ? ' (Active)' : ''}</strong><p className="lb-weak">{v.summary}</p></div>
                <span>
                  <Button variant="base" aria-label={`Open version ${v.version}`} onClick={() => open(v.version)}>Open</Button>{' '}
                  {flow.locked ? null : <Button variant="base" disabled={disabled || busy} aria-label={on ? 'Deactivate' : `Activate version ${v.version}`} onClick={() => activate(on ? null : v.version)}>{on ? 'Deactivate' : 'Activate'}</Button>}
                </span>
              </li>
            );
          })}
        </ul>
      ) : versions.loading ? <Spinner /> : null}
    </aside>
  );
}
