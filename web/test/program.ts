import { serverWorld, type ServerWorld } from '../../apps/sales/test/server/world';
import { httpTransport } from '../src/sales/api/http';
import type { Transport } from '../src/sales/api/client';

/** The program's own server on a database in memory, with what every new installation holds. Slow to make: one for a whole file. */
export async function program(): Promise<{ readonly world: ServerWorld; readonly transport: Transport; readonly close: () => Promise<void> }> {
  const world = await serverWorld();
  const network = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const { method = 'GET', body, headers = {} } = init ?? {};
    const answer = await world.app.inject({
      method: method as 'GET', url: String(input), headers: { host: '127.0.0.1:4620', ...(headers as Record<string, string>) }, ...(body !== undefined && body !== null && { payload: String(body) }),
    });
    const sent = Object.entries(answer.headers).map(([name, value]): [string, string] => [name, String(value)]);
    return new Response(answer.statusCode === 204 ? null : answer.rawPayload as BodyInit, { status: answer.statusCode, headers: sent });
  };
  return { world, transport: httpTransport(), close: async () => { globalThis.fetch = network; await world.close(); } };
}
