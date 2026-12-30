import { notFound } from '@sales-suite/app-builder';
import { routesFor, type SalesCall } from '../http/route.js';
import { markImportant } from '../intelligence/important.js';
import { INTELLIGENCE_OBJECTS, intelligenceView, type IntelligenceObject } from '../intelligence/view.js';

function objectOf({ params }: SalesCall): IntelligenceObject {
  const object = INTELLIGENCE_OBJECTS.find((o) => o === params.name('object'));
  if (!object) throw notFound('This view');
  return object;
}

export const intelligenceRoutes = routesFor('page', [
  { method: 'POST', path: '/intelligence/:object/query', need: 'object:see', run: (call) => intelligenceView(call, objectOf(call)) },
  { method: 'PUT', path: '/intelligence/:object/:id/important', need: 'object:see', run: (call) => markImportant(call, objectOf(call)) },
]);
