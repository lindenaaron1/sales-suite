import type { TabBody } from '../../../sales/nav/tabs';
import type { BuilderApi } from '../../api/client';
import type { Design, PageBody } from '../../engine';

/** A tab that opens an app page: its body names the page. */
export type PageTabBody = { readonly label: string } & Required<Pick<TabBody, 'page' | 'icon'>>;

/** An app page needs a tab before an app can list it under Navigation Items. */
export async function ensureTab(api: BuilderApi, page: Design<PageBody>): Promise<void> {
  const tabs = await api.designs<TabBody>('tab');
  if (tabs.some((t) => t.body.page?.toLowerCase() === page.name.toLowerCase())) return;
  const taken = new Set(tabs.map((t) => t.name.toLowerCase()));
  let name = page.name;
  for (let n = 1; taken.has(name.toLowerCase()); n++) name = `${page.name}_${n}`;
  const body: PageTabBody = { label: page.label, page: page.name, icon: 'standard:app' };
  await api.create({ kind: 'tab', name, label: page.label, body, baseVersion: null, summary: `Made with the page "${page.label}"` });
}
