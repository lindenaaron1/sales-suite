import { useMemo } from 'react';
import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { text } from '../../../../../packages/platform/src/reports/body';
import { useLoad } from '../../../sales/api/context';
import { useReportApi } from '../api';
import { commonFields, FieldBook, type ReportField, type ReportTypeFields } from '../model/fields';
import { blocksOf, isJoined } from '../model/report';

export interface Books {
  /** The fields of the report, or of one block of a joined one. */
  readonly of: (block: number | null) => FieldBook;
  /** What the rows of the whole report can be grouped by. */
  readonly groupable: readonly ReportField[];
  readonly loading: boolean;
  readonly error: string | null;
}

/** The fields of every report type in the report. */
export function useBooks(body: JsonObject): Books {
  const api = useReportApi();
  const joined = isJoined(body);
  const types = (joined ? blocksOf(body).map((b) => text(b['reportType'])) : [text(body['reportType'])]).filter((t): t is string => t !== null);
  const names = [...new Set(types)].sort();
  const loaded = useLoad(names.length ? `report-types ${names.join(' ')}` : null, async () => new Map(await Promise.all(names.map(async (n): Promise<[string, ReportTypeFields]> => [n, await api.fields(n)]))));
  return useMemo(() => {
    const bookOf = (part: JsonObject): FieldBook => new FieldBook(loaded.data?.get(text(part['reportType']) ?? '') ?? null, part);
    const blocks = joined ? blocksOf(body).map(bookOf) : [];
    const whole = joined ? blocks[0] ?? new FieldBook(null) : bookOf(body);
    return {
      of: (block) => (block === null ? whole : blocks[block] ?? whole),
      groupable: joined ? commonFields(blocks) : whole.all.filter((f) => f.groupable), loading: loaded.loading, error: loaded.error,
    };
  }, [body, joined, loaded.data, loaded.loading, loaded.error]);
}
