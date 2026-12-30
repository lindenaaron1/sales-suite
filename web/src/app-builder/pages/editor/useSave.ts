import { useRef, useState, type Dispatch, type ReactNode } from 'react';
import { useToast } from '../../../ui';
import { CrmError, messageOf } from '../../api/client';
import { apiNameProblem } from '../../designs/names';
import { useNeeds } from '../../designs/needs';
import { validatePage, type Design, type DescribeView, type JsonObject, type PageBody } from '../../engine';
import { useApi } from '../../frame/context';
import type { EditorAction, EditorState, PageDraft } from './state';

export interface Problem { readonly level: 'error' | 'warning'; readonly message: string; readonly at: string | null }

/** What stops a save, and what is only worth a look. */
export function problemsOf({ name, body }: PageDraft, describe: DescribeView | null): readonly Problem[] {
  const own: Problem[] = [];
  const nameProblem = apiNameProblem(name);
  if (nameProblem) own.push({ level: 'error', message: `API Name: ${nameProblem}`, at: null });
  const found = validatePage(body, describe ? { fields: describe.fields } : {});
  return [...own, ...found.map((p) => ({ level: p.level, message: p.message, at: p.identifier }))];
}

export interface Saving {
  readonly busy: boolean;
  readonly error: string | null;
  readonly problems: readonly Problem[];
  readonly clear: () => void;
  /** Somebody saved a newer version in the meantime: its number. */
  readonly newer: number | null;
  /** The window that asks before something another design needs goes. */
  readonly question: ReactNode;
  readonly save: (over?: number) => Promise<Design<PageBody> | null>;
}

interface SaveOptions {
  readonly state: EditorState;
  readonly dispatch: Dispatch<EditorAction>;
  readonly design: Design<PageBody> | null;
  readonly describe: DescribeView | null;
  readonly onSaved: (design: Design<PageBody>, isNew: boolean) => void;
}
export function useSave({ state, dispatch, design, describe, onSaved }: SaveOptions): Saving {
  const api = useApi();
  const toast = useToast();
  const { guard, question } = useNeeds('Save Anyway');
  /** The page on the server, when a rename went through but the save after it did not. The new name is a version of its own. */
  const renamed = useRef<{ readonly name: string; readonly version: number } | null>(null);
  const [now, setNow] = useState<Pick<Saving, 'busy' | 'error' | 'problems' | 'newer'>>({ busy: false, error: null, problems: [], newer: null });

  const save = async (over?: number): Promise<Design<PageBody> | null> => {
    const draft = state.now;
    const found = problemsOf(draft, describe);
    const errors = found.filter((p) => p.level === 'error');
    if (errors.length) {
      setNow({ busy: false, error: null, problems: errors, newer: null });
      dispatch({ type: 'select', id: errors[0]!.at });
      return null;
    }
    setNow({ busy: true, error: null, problems: [], newer: null });
    try {
      const label = draft.body.masterLabel.trim();
      const body = { ...draft.body, masterLabel: label };
      const request = { kind: 'page', name: draft.name, label, body: body as unknown as JsonObject, summary: '' } as const;
      const known = renamed.current ?? design;
      if (known && known.name !== draft.name) renamed.current = await api.rename({ kind: 'page', name: known.name }, { name: draft.name });
      const from = Math.max(design?.version ?? 0, renamed.current?.version ?? 0);
      const answer = design ? await guard((confirmed) => api.save({ ...request, ...confirmed, baseVersion: over ?? from })) : await api.create({ ...request, baseVersion: null });
      if (!answer) {
        setNow({ busy: false, error: null, problems: [], newer: null });
        return null;
      }
      const { design: saved, problems } = answer;
      renamed.current = null;
      dispatch({ type: 'saved', draft });
      setNow({ busy: false, error: null, newer: null, problems: problems.map((p) => ({ level: p.severity, message: p.message, at: p.at })) });
      toast({ variant: 'success', title: `"${saved.label}" was saved.` });
      const page = saved as unknown as Design<PageBody>;
      onSaved(page, design === null);
      return page;
    } catch (e) {
      const newer = e instanceof CrmError && e.status === 409 && typeof e.current === 'number' ? e.current : null;
      setNow({ busy: false, error: newer === null ? messageOf(e) : null, problems: [], newer });
      return null;
    }
  };
  return { ...now, question, save, clear: () => setNow({ busy: false, error: null, problems: [], newer: null }) };
}
