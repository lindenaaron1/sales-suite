import type { Design, JsonObject, RunContext } from '../contracts.js';
import type { DesignStore } from '../design-store/index.js';
import type { FlowBody } from './metadata.js';
import type { FlowProvider, FlowSource } from './types.js';

function source(name: string, label: string, version: number, body: JsonObject): FlowSource {
  return { name, label, version, body: body as unknown as FlowBody };
}

const active = (d: Design): FlowSource => ({ id: d.id, ...source(d.name, d.label, d.activeVersion!, d.body), ...(d.createdAt !== undefined && { createdAt: d.createdAt }) });

/** Automations as the design store keeps them. */
export function designFlows(designs: () => DesignStore): FlowProvider {
  const all = (ctx: RunContext): Promise<readonly Design[]> => designs().list(ctx, { kind: 'flow' });
  return {
    active: async (ctx) => (await designs().listActive(ctx, { kind: 'flow' })).map(active),
    async get(ctx: RunContext, name, version) {
      const ref = { kind: 'flow', name } as const;
      if (version === undefined) {
        const found = await designs().getActive(ctx, ref);
        return found && active(found);
      }
      const found = await designs().version(ctx, ref, version);
      const id = found && (await designs().get(ctx, ref))?.id;
      return found && { ...source(name, found.label, found.version, found.body), ...(id && { id }) };
    },
    nameOf: async (ctx, id) => (await all(ctx)).find((design) => design.id === id)?.name ?? null,
    stamp: (ctx) => designs().generation(ctx, ['flow']),
  };
}
