import { Button, Icon, InlineAlert, Spinner } from '../../../ui';
import { withQuery } from '../../../sales/api/client';
import type { ObjectDef } from '../../engine';
import { useApi, useLoad } from '../../frame/context';
import { useGo } from '../../frame/leave';
import { pathTo } from '../../frame/routes';
import { Go, SetupCard } from '../../objects/shared';
import type { TriggersView } from '../flow';
import { orderText } from './Column';
import { MOMENT_TITLES } from './model';
import { explorerPath, TRIGGERS } from './paths';

const WHEN: Readonly<Record<string, string>> = { Create: 'Created', Update: 'Updated', Delete: 'Deleted' };

/** The automations that a record of one object starts. */
export function ObjectTriggers({ object }: { readonly object: ObjectDef }) {
  const api = useApi();
  const go = useGo();
  const { data, error, loading } = useLoad(`triggers ${object.name}`, () => api.call<TriggersView>('GET', withQuery(TRIGGERS, { object: object.name })));
  return (
    <SetupCard over={object.label} title="Object Automations" actions={<Button onClick={() => go(explorerPath(object.name))}>Order of Automations</Button>}>
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      {data?.flows.length === 0 ? <p className="lb-weak">No automation starts from a record of this object.</p> : null}
      {data && data.flows.length > 0 ? (
        <table className="lb-table">
          <thead><tr><th scope="col">Automation Label</th><th scope="col">Trigger</th><th scope="col">Runs</th><th scope="col">Trigger Order</th><th scope="col">Status</th></tr></thead>
          <tbody>
            {data.flows.map((f) => (
              <tr key={f.name}>
                <th scope="row">{f.locked ? <Icon name="utility:lock" size="xx-small" title={f.locked} /> : null} <Go to={pathTo('automations', f.name)}>{f.label}</Go></th>
                <td>{f.events.map((e) => WHEN[e]).join(', ')}</td><td>{MOMENT_TITLES[f.moment].when}</td><td>{orderText(f.order)}</td><td>{f.active ? `Active (V${f.version})` : 'Inactive'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : loading && !data ? <Spinner /> : null}
    </SetupCard>
  );
}
