import { useState, type ComponentType } from 'react';
import { Button, Card } from '../../ui';
import { usePage } from './context';
import type { ComponentProps } from './types';

/** The server writes it on the page that a link of another website, or of another program on this computer, opened. Whoever has pressed something here since then chooses the pages themselves. */
const chosenElsewhere = (): boolean => globalThis.document?.documentElement.dataset['openedBy'] === 'another-site' && globalThis.navigator?.userActivation?.hasBeenActive !== true;

/** For a component that runs an automation as soon as its page opens: another website must not start one by opening the page. */
export function afterPress(Part: ComponentType<ComponentProps>): ComponentType<ComponentProps> {
  return function AfterPress(props) {
    const { mode } = usePage();
    const [waits, setWaits] = useState(chosenElsewhere);
    if (!waits || mode === 'edit') return <Part {...props} />;
    return (
      <Card title="Automation">
        <div className="dl-empty">
          <p className="dl-none">A link outside Sales Suite opened this page, so its automation has not started.</p>
          <Button onClick={() => setWaits(false)}>Run it</Button>
        </div>
      </Card>
    );
  };
}
