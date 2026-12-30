import type { AiMode, AiView, NotSentView, SampleDataView, SessionView } from '../../../packages/platform/src/api.js';
import type { Json } from '../../../packages/platform/src/contracts.js';
import type { ThisComputerView } from '../../../packages/platform/src/team-api.js';
import type { Method, Transport } from '../sales/api/client';
import { teamMode } from '../team/store';

/** The server's answers for the settings, one function each. */
export function createSettings(send: Transport) {
  const call = async <T>(method: Method, path: string, body?: unknown): Promise<T> => (await send({ method, path, ...(body !== undefined && { body }) })).data as T;
  return {
    // In a team Sales isn't switched on for everybody: then the server takes the first app that is.
    session: () => call<SessionView>('GET', teamMode() === 'solo' ? '/session?app=Sales' : '/session'),
    keep: (key: string, value: Json) => call<unknown>('PUT', '/settings', { key, value }),
    timeZone: (timeZone: string) => call<{ readonly timeZone: string }>('PUT', '/time-zone', { timeZone, chosen: true }),
    me: (id: string, values: Readonly<Record<string, string | null>>) => call<unknown>('PATCH', `/records/User/${encodeURIComponent(id)}`, { values }),
    sample: () => call<SampleDataView>('GET', '/sample-data'),
    deleteSample: () => call<SampleDataView>('DELETE', '/sample-data'),
    notSent: (before: string | null = null) => call<NotSentView>('GET', `/not-sent${before === null ? '' : `?before=${encodeURIComponent(before)}`}`),
    forgetNotSent: () => call<unknown>('DELETE', '/not-sent'),
    ai: () => call<AiView>('GET', '/ai'),
    setAi: (mode: AiMode) => call<AiView>('PUT', '/ai', { mode }),
  };
}

/** What starts the connection on the computer the person sits at. In an office that isn't always the main computer, whose own paths `GET /ai` gives. Null: nobody here knows. */
export async function thisComputer(): Promise<ThisComputerView['ai']> {
  try {
    const res = await fetch('/api/this-computer', { cache: 'no-store', headers: { accept: 'application/json' } });
    return res.ok ? ((await res.json()) as Partial<ThisComputerView> | null)?.ai ?? null : null;
  } catch {
    return null;
  }
}
export type SettingsApi = ReturnType<typeof createSettings>;
