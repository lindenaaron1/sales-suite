import { useMemo, useState } from 'react';
import type { FlowScreenView } from '../../../../../packages/platform/src/api';
import { CrmProvider } from '../../../sales/api/context';
import { FlowBody, FlowButtons, useFlow } from '../../../sales/record/FlowScreens';
import { Button, InlineAlert } from '../../../ui';
import type { JsonObject } from '../../engine';
import { useCrm, useSession } from '../../frame/context';
import type { TraceStep } from '../flow';
import { Trace } from './Trace';

interface ScreenRunProps {
  readonly request: JsonObject;
  readonly rollback: boolean;
  readonly onShow: (name: string) => void;
  readonly onClose: () => void;
}
/** Nothing has run: only the question is there. */
const askedFirst = (question: NonNullable<FlowScreenView['question']>): FlowScreenView =>
  ({ runId: '', finished: false, screen: null, values: {}, choices: {}, errors: [], canGoBack: false, isLast: false, result: null, question });

/**
 * The flow's screens, drawn by Sales's own code, so that they look here as they do for the people who use them.
 * That code starts a flow through Sales's client; here the client starts it as a debug run and keeps the log.
 */
export function ScreenRun({ request, rollback, onShow, onClose }: ScreenRunProps) {
  const crm = useCrm();
  const session = useSession();
  const [trace, setTrace] = useState<readonly TraceStep[]>([]);
  const debugging = useMemo(() => {
    const seen = (view: FlowScreenView): FlowScreenView => {
      if (view.trace) setTrace(view.trace as unknown as readonly TraceStep[]);
      if (!view.finished && !view.screen && !view.question) throw new Error(view.errors[0]?.message ?? 'The automation failed.');
      return view;
    };
    return crm.changed((calls) => ({
      flowStart: async (_name: string, { confirmed }: Parameters<typeof crm.flowStart>[1]) => {
        const { screens, question } = (await calls.send({ method: 'POST', path: '/builder/flows/debug', body: { ...request, ...(confirmed !== undefined && { confirmed }) } })).data as { readonly screens?: FlowScreenView; readonly question?: FlowScreenView['question'] };
        if (question) return askedFirst(question);
        if (!screens) throw new Error('This version of the automation has no screens. Close this run and start it again.');
        return seen(screens);
      },
      flowStep: async (...step: Parameters<typeof crm.flowStep>) => seen(await calls.flowStep(...step)),
    }));
  }, [crm, request]);
  return (
    <CrmProvider crm={debugging} session={session}>
      <Screens name={String(request['name'])} rollback={rollback} onClose={onClose} />
      <Trace steps={trace} onShow={onShow} />
    </CrmProvider>
  );
}

function Screens({ name, rollback, onClose }: { readonly name: string; readonly rollback: boolean; readonly onClose: () => void }) {
  const [done, setDone] = useState(false);
  const run = useFlow(name, null, undefined, () => setDone(true));
  if (done) return <InlineAlert variant="success">The automation finished. {rollback ? 'Every change was rolled back.' : 'The changes were kept.'}</InlineAlert>;
  return (
    <section className="fb-run" aria-label="The automation">
      <FlowBody run={run} />
      <div className="lb-buttons"><Button onClick={onClose}>Stop</Button><FlowButtons run={run} /></div>
    </section>
  );
}
