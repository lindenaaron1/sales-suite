import { useEffect, useRef } from 'react';
import type { StartPlace } from '../../../../packages/platform/src/api.js';
import type { JsonObject } from '../../../../packages/platform/src/contracts.js';
import { useAskToClose } from '../../lib/unsaved';
import { Modal } from '../../ui';
import { useTellChanges } from '../api/context';
import { useNavigation, useOwnAddress } from '../nav/context';
import { useActions } from './actions';
import { FlowBody, FlowButtons, hasButtons, useFlow } from './FlowScreens';

export interface FlowWindowProps {
  readonly name: string;
  readonly label: string;
  readonly recordId: string | null;
  readonly inputs?: JsonObject;
  /** Where to go when it has finished, as its button's address says. */
  readonly retURL?: string | null;
  /** Opened by one of the record's own buttons, where the window is wider. */
  readonly button?: boolean;
  /** The design of the button or the quick action. */
  readonly place?: StartPlace;
  readonly onClose: () => void;
}

/** An automation with screens in a window. Closing it before its last screen saves nothing. */
export function FlowWindow({ name, label, recordId, inputs, retURL, button = false, place, onClose }: FlowWindowProps) {
  const { apply } = useActions();
  const { go } = useNavigation();
  const ownAddress = useOwnAddress();
  const tell = useTellChanges();
  const run = useFlow(name, recordId, inputs, (result) => {
    saved();
    onClose();
    changed();
    const back = retURL && ownAddress(retURL);
    if (back) {
      go(back);
      // That page may be the one already open.
      tell([{ object: '*', id: '*' }]);
    }
    apply(result);
  }, place);
  // The answer names only what the automation says it changed; it may have changed anything of the record.
  const changed = (): void => { if (recordId) tell([{ object: '*', id: recordId }]); };
  const closeNow = (): void => {
    onClose();
    // On its last screen the automation has already saved.
    if (run.view?.isLast) changed();
  };
  const { close, saved } = useAskToClose(run.touched, closeNow);
  const body = useRef<HTMLDivElement>(null);
  // The window is open before its first screen has come, too early for the window itself to find the first field.
  useEffect(() => { body.current?.querySelector<HTMLElement>('input:not([disabled]), textarea:not([disabled])')?.focus(); }, [run.arrivals]);
  return <Modal title={label} size={button ? 'record' : 'small'} onClose={close} footer={hasButtons(run) ? <FlowButtons run={run} onNotNow={onClose} /> : undefined}><div ref={body}><FlowBody run={run} /></div></Modal>;
}
