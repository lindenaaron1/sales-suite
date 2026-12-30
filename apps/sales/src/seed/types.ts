import type { JsonObject } from '@sales-suite/platform';
import type { SeedDesign } from '@sales-suite/platform/design-store';

/** One design in `apps/sales/seed/<kind>/`. */
export type SeedFile = SeedDesign<JsonObject>;
