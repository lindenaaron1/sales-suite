import type { IconName } from '../../../ui';
import type { JsonObject } from '../../engine';
import { FLOW_TYPES } from './body';
import type { FlowDraft } from './state';

export type NewFlowType = keyof typeof FLOW_TYPES;

/** The start choices, in the order and with the words of "New Automation". */
export const NEW_FLOWS: readonly { readonly type: NewFlowType; readonly label: string; readonly icon: IconName; readonly description: string }[] = [
  { type: 'screen', label: FLOW_TYPES.screen, icon: 'utility:desktop', description: 'Asks for input on screens. It starts from a button or a page.' },
  { type: 'record', label: FLOW_TYPES.record, icon: 'utility:record_update', description: 'Launches when a record is created, updated, or deleted. This automation runs in the background.' },
  { type: 'scheduled', label: FLOW_TYPES.scheduled, icon: 'utility:clock', description: 'Starts by itself at the times you choose, once or for each record it finds.' },
  { type: 'autolaunched', label: FLOW_TYPES.autolaunched, icon: 'utility:flow', description: 'Launches when invoked by another automation or a button. This automation runs in the background.' },
];

const STARTS: Readonly<Record<NewFlowType, JsonObject>> = {
  screen: {}, autolaunched: {},
  record: { object: '', recordTriggerType: 'Create', triggerType: 'RecordAfterSave' },
  scheduled: { schedule: { frequency: 'Daily', startDate: '', startTime: '' }, triggerType: 'Scheduled' },
};

export const newFlow = (type: NewFlowType): FlowDraft => ({
  label: '',
  body: { apiVersion: 67, environments: 'Default', label: '', processType: type === 'screen' ? 'Flow' : 'AutoLaunchedFlow', start: { locationX: 50, locationY: 0, ...STARTS[type] }, status: 'Draft' },
});
