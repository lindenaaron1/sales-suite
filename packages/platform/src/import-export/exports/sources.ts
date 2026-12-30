import type { ExportRequest, ListQuery } from '../../api.js';
import type { JsonObject, QuerySpec, RunContext } from '../../contracts.js';
import type { ExportTable } from '../write/cells.js';

/** What a screen shows, as a query: its filters and sort, without a limit, and its columns with the labels it gives them. */
export interface SourceQuery {
  readonly name: string;
  readonly spec: QuerySpec;
  readonly columns: readonly { readonly field: string; readonly label?: string }[];
  /** Ids in the order of the screen, where no sort gives it ("Recently Viewed"). The query still says which records. */
  readonly order?: readonly string[];
}

/** The server gives these, because it already turns lists and reports into rows for the screens. */
export interface ExportSources {
  list?(ctx: RunContext, source: { readonly object: string; readonly name: string; readonly query: ListQuery }): Promise<SourceQuery>;
  /** `formatted` has group headings and totals as bold rows. `body`: the report as the person changed it, unchecked. */
  report?(ctx: RunContext, name: string, layout: NonNullable<ExportRequest['reportLayout']>, body?: JsonObject): Promise<ExportTable>;
}
