import { useCallback, useState, type FormEvent, type ReactNode } from 'react';
import { CrmError, messageOf } from '../../sales/api/client';
import { figures } from '../../team/Authenticator';
import type { Proof } from '../../team/api';
import { Entry } from '../../team/SecretInput';
import { Button, InlineAlert, Modal } from '../../ui';
import { NotDone } from './parts';

type Needed = readonly (keyof Proof)[];

const FIELDS: ReadonlySet<string> = new Set<keyof Proof>(['password', 'code']);
/** What the server wants to have typed before it does this. Empty when it refused for another reason. */
export function neededOf(error: unknown): Needed {
  if (!(error instanceof CrmError) || error.status !== 400) return [];
  return error.errors.flatMap(({ field, code }) => (code === 'NEEDED' && field !== null && FIELDS.has(field) ? [field as keyof Proof] : []));
}
/** Whether what was typed is wrong, or nothing was decided yet. The server looks at it first, so any other refusal is about the request itself. */
const aboutProof = (error: unknown): boolean => error instanceof CrmError && ([0, 401, 429].includes(error.status) || (error.status === 400 && /\b(password|code)\b/i.test(error.message)));
/** A code of the app may be typed with a space in it; a recovery code goes as it is. */
export const typedCode = (code: string): string => (/^\d{6}$/.test(figures(code)) ? figures(code) : code.trim());

interface Question { readonly needed: Needed; readonly send: (proof: Proof) => Promise<void>; readonly cancel: () => void }

export interface Proving {
  /** Runs `work`. When the server asks for the password first, the person is asked, and `work` runs again with what they typed. */
  readonly prove: <T>(work: (proof: Proof) => Promise<T>) => Promise<T>;
  /** The window that asks. It has to be drawn. */
  readonly question: ReactNode;
}

/** For what only the person themself may do: the server says when it wants their password, and a code of their phone, again. */
export function useProof(): Proving {
  const [asked, setAsked] = useState<Question | null>(null);
  const prove = useCallback(async <T,>(work: (proof: Proof) => Promise<T>): Promise<T> => {
    try {
      return await work({});
    } catch (error) {
      const needed = neededOf(error);
      if (needed.length === 0) throw error;
      return new Promise<T>((done, failed) => {
        const over = (): void => setAsked(null);
        setAsked({
          needed,
          cancel: () => { over(); failed(new NotDone()); },
          send: async (proof) => {
            try {
              const answer = await work(proof);
              over();
              done(answer);
            } catch (e) {
              // Something was typed wrong, or one more thing is wanted: the window stays.
              if (aboutProof(e)) throw e;
              over();
              failed(e as Error);
            }
          },
        });
      });
    }
  }, []);
  return { prove, question: asked ? <ProofWindow {...asked} /> : null };
}

function ProofWindow({ needed, send, cancel }: Question) {
  const [boxes, setBoxes] = useState<Needed>(needed);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const withCode = boxes.includes('code');
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    // The page below has a form of its own.
    e.stopPropagation();
    if (password === '' || (withCode && code.trim() === '')) { setError(withCode ? 'Type your password and the code from your phone.' : 'Type your password.'); return; }
    setBusy(true);
    try {
      await send({ password, ...(withCode && { code: typedCode(code) }) });
    } catch (failure) {
      const more = neededOf(failure).filter((field) => !boxes.includes(field));
      setBoxes([...boxes, ...more]);
      setError(more.length > 0 ? null : messageOf(failure));
      // Each code of the app works once.
      setCode('');
      setBusy(false);
    }
  };
  return (
    <Modal title="Is it you?" onClose={cancel} footer={<><Button onClick={cancel}>Cancel</Button><Button type="submit" form="prove" variant="brand" disabled={busy}>Go On</Button></>}>
      <form id="prove" className="st-form st-form_narrow" onSubmit={(e) => void submit(e)} noValidate>
        <p>For this you type your password again, so that nobody can do it at a computer you left open.</p>
        <Entry label="Your password" required secret fill="current-password" name="password" value={password} onChange={setPassword} autoFocus />
        {withCode ? <Entry label="The code from your phone" required numbers fill="one-time-code" name="code" value={code} onChange={setCode} /> : null}
        {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      </form>
    </Modal>
  );
}
