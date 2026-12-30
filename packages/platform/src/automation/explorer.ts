import type { Design, JsonObject } from '../contracts.js';
import type { FlowBody, FlowScheduledPath, FlowStart } from './metadata.js';
import type { InOrder } from './order.js';

export type TriggerMoment = 'before' | 'after' | 'delete';
export type TriggerEvent = 'Create' | 'Update' | 'Delete';

const MOMENTS: Readonly<Record<string, TriggerMoment>> = { RecordBeforeSave: 'before', RecordAfterSave: 'after', RecordBeforeDelete: 'delete' };

/** A record-triggered automation as the list of what runs on an object shows it: the active version, or the newest when none is active. */
export interface TriggeredFlow extends InOrder {
  readonly label: string;
  readonly description: string;
  readonly object: string;
  readonly moment: TriggerMoment;
  readonly events: readonly TriggerEvent[];
  /** The version that the other members speak about. */
  readonly version: number;
  readonly newestVersion: number;
  readonly active: boolean;
  /** False when only its other paths do something. */
  readonly runsAtOnce: boolean;
  readonly paths: readonly Pick<FlowScheduledPath, 'name' | 'label' | 'pathType' | 'timeSource' | 'recordField' | 'offsetNumber' | 'offsetUnit'>[];
  /** Why its place can't be changed. */
  readonly locked: string | null;
  readonly updatedAt: string;
  readonly updatedBy: string;
}

/** Something the program itself does around a save, after every automation. No design holds it, so nobody can move it. */
export interface ProgramStep {
  readonly id: string;
  readonly label: string;
  readonly lines: readonly string[];
  readonly objects: readonly string[];
  readonly events: readonly TriggerEvent[];
  readonly moment: TriggerMoment;
}

/** GET and PUT /builder/flows/triggers */
export interface TriggersView {
  readonly flows: readonly TriggeredFlow[];
  readonly steps: readonly ProgramStep[];
}

const eventsOf = ({ recordTriggerType: type }: FlowStart, moment: TriggerMoment): readonly TriggerEvent[] =>
  moment === 'delete' ? ['Delete'] : type === 'CreateAndUpdate' ? ['Create', 'Update'] : type === 'Create' || type === 'Update' ? [type] : [];

/** Null for an automation that no record starts. */
export function triggeredFlow(newest: Design<JsonObject>, active: Design<JsonObject> | null): TriggeredFlow | null {
  const { label, body: json } = active ?? newest;
  const body = json as unknown as FlowBody;
  const { start } = body;
  const moment = MOMENTS[start?.triggerType ?? ''];
  if (!start?.object || !moment) return null;
  const paths = (start.scheduledPaths ?? []).filter((p) => p.connector);
  return {
    name: newest.name, label, description: body.description ?? '', object: start.object, moment, events: eventsOf(start, moment), order: body.triggerOrder ?? null, createdAt: newest.createdAt,
    version: active ? newest.activeVersion! : newest.version, newestVersion: newest.version, active: active !== null,
    runsAtOnce: Boolean(start.connector) || paths.length === 0, paths: paths.map(({ connector: _, ...path }) => path),
    locked: newest.locked ? newest.lockReason ?? 'This automation is locked.' : null, updatedAt: newest.updatedAt, updatedBy: newest.updatedBy,
  };
}

/** The same automation with another Trigger Order; null takes the number away. */
export function withOrder(body: JsonObject, order: number | null): JsonObject {
  const { triggerOrder: _, ...rest } = body;
  return order === null ? rest : { ...rest, triggerOrder: order };
}
