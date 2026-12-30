import { Button, Modal } from '../../ui';
import type { ActionWindowProps } from './actions';

/** For a button whose window this program doesn't have, such as one named in an imported design. */
export function WaitingWindow({ action, onClose }: ActionWindowProps) {
  return <Modal title={action.label} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}><p>Sales Suite has no window for this button. Take the button off the page in the App Builder, or choose another action for it.</p></Modal>;
}
