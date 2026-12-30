import type { Design, JsonObject } from '@sales-suite/platform';
import type { EmailTemplate } from '@sales-suite/platform/api';
import { BadInput, notFound } from '@sales-suite/app-builder';
import { cleanHtml } from '../core/clean-html.js';
import { saveNew } from '../data/new-design.js';
import { routesFor, type SalesCall } from '../http/route.js';
import { forEverybody } from '../team/need.js';

/** The body of an `emailTemplate` design. */
interface TemplateBody {
  readonly folder?: string | null;
  readonly subject?: string;
  readonly html?: string;
}

const kind = 'emailTemplate';

function viewOf({ name, label, body, ownerId, version, updatedAt }: Design<TemplateBody>): EmailTemplate {
  return {
    id: name, name: label, folder: body.folder ?? null, subject: body.subject ?? '',
    // Cleaned again: the Builder can save or bring back a version without this route.
    html: cleanHtml(body.html ?? ''), shared: ownerId === null, version, lastModified: updatedAt,
  };
}

async function changeable(call: SalesCall): Promise<Design<TemplateBody>> {
  const template = await call.core.platform.designs.get<TemplateBody>(call.ctx, { kind, name: call.params.designName('id') });
  if (!template) throw notFound('This e-mail template');
  return template;
}

function wanted({ body }: SalesCall): { readonly label: string; readonly body: JsonObject; readonly shared: boolean } {
  const label = body.text('name', { max: 80 }).trim();
  if (!label) throw new BadInput('Enter a template name.');
  const [subject, html] = [body.text('subject', { max: 255, fallback: '' }), body.text('html', { max: 200_000, fallback: '' })];
  return { label, shared: body.bool('shared', false), body: { folder: body.textOrNull('folder', 80), subject, html: cleanHtml(html) } };
}

export const emailTemplateRoutes = routesFor('page', [
  {
    method: 'GET', path: '/email-templates', need: 'in',
    run: async (call) => ({ templates: (await call.core.platform.designs.list<TemplateBody>(call.ctx, { kind })).map(viewOf) }),
  },
  {
    method: 'POST', path: '/email-templates', need: 'in',
    run: async (call) => {
      const { label, body, shared } = wanted(call);
      if (shared) forEverybody(call.user, 'a template');
      const made = await saveNew(call.core, call.ctx, { kind, label, fallback: 'Template', body, ownerId: shared ? null : call.user.id, summary: 'Made this template' });
      return viewOf(made as Design<TemplateBody>);
    },
  },
  {
    method: 'PUT', path: '/email-templates/:id', need: 'in',
    run: async (call) => {
      const { designs, records } = call.core.platform;
      const template = await changeable(call);
      const { label, body, shared } = wanted(call);
      if (shared || template.ownerId === null) forEverybody(call.user, 'a template');
      const baseVersion = call.body.int('version', { min: 1 });
      const ref = { kind, name: template.name } as const;
      return records.transaction(call.ctx, async (tx) => {
        let saved: Design = await designs.save(tx, { ...ref, label, body, baseVersion, summary: 'Changed this template' });
        if (shared !== (template.ownerId === null)) saved = await designs.share(tx, ref, shared ? null : call.user.id);
        return viewOf(saved as Design<TemplateBody>);
      });
    },
  },
  {
    method: 'DELETE', path: '/email-templates/:id', need: 'in',
    run: async (call) => {
      const template = await changeable(call);
      if (template.ownerId === null) forEverybody(call.user, 'a template');
      await call.core.platform.designs.remove(call.ctx, { kind, name: template.name });
      return { ok: true };
    },
  },
]);
