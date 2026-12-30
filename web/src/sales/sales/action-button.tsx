import { textOf } from '../../../../packages/platform/src/page-engine/index.js';
import { Button } from '../../ui';
import { usePage } from '../page/context';
import type { ComponentProps } from '../page/types';
import { useActions } from '../record/actions';

/** One large button for any action of the object. */
export function ActionButton({ component }: ComponentProps) {
  const { resolved, object, record } = usePage();
  const { run } = useActions();
  const name = textOf(component, 'actionName');
  const action = resolved.actions.find((a) => a.name === name || a.target === name);
  const look = textOf(component, 'look');
  return (
    <Button size="large" variant={look === 'brand' || look === 'destructive' ? look : 'neutral'} disabled={!action}
      onClick={() => action && object && record && run(action, { object, ids: [record.id], record, shownBy: { page: resolved.page.name, part: component.identifier } })}>{textOf(component, 'label') || action?.label || name || 'Button'}</Button>
  );
}
