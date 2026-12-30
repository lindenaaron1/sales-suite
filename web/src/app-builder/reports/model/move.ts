import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { moveItem } from '../../../ui';
import { addColumn, addGroup, columnsOf, groupLimit, groupsOf, isGrouped, orderColumns, orderGroups, removeGroup, sameName, type Axis } from './report';

export type Shelf = Axis | 'columns';

/** Drops a field on one of the three lists of the outline: from the Fields panel, from another list, or to another place in the same one. */
export function dropField(body: JsonObject, field: string, to: Shelf, at: number, isDate: boolean): JsonObject {
  if (to === 'columns') {
    const columns = columnsOf(body);
    const from = columns.findIndex((c) => sameName(c.field, field));
    if (from >= 0) return orderColumns(body, moveItem(columns, from, at));
    return addColumn(isGrouped(body, field) ? removeGroup(body, field) : body, field, at);
  }
  const groups = groupsOf(body, to);
  const from = groups.findIndex((g) => sameName(g.field, field));
  if (from >= 0) return orderGroups(body, to, moveItem(groups, from, at));
  const other: Axis = to === 'down' ? 'across' : 'down';
  const there = groupsOf(body, other);
  const moving = there.find((g) => sameName(g.field, field));
  if (!moving) return addGroup(body, to, field, isDate, at);
  // Not removeGroup: it would turn the column groups that are left into row groups.
  const without = orderGroups(body, other, there.filter((g) => g !== moving));
  return groupLimit(without, to) === null ? orderGroups(without, to, [...groups.slice(0, at), moving, ...groups.slice(at)]) : body;
}
