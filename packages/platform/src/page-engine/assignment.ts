/**
 * Who sees a page: the body of a `pageAssignment` design. `app` null is the default for every app, `role` null every role.
 * `pageOrSobjectType` is an object, or `standard-home` for the Home tab.
 */
export interface PageAssignmentBody {
  readonly app: string | null;
  readonly role?: string | null;
  readonly actionName: 'View' | 'Tab';
  readonly pageOrSobjectType: string;
  readonly formFactor?: 'Large' | 'Medium' | 'Small';
  readonly page: string;
}

export interface PageRequest { readonly target: string; readonly app: string | null; readonly role: string }

export const HOME_TARGET = 'standard-home';

export type AssignmentLevel = 'org' | 'app' | 'app-role';
export const levelOf = (a: PageAssignmentBody): AssignmentLevel => (a.role ? 'app-role' : a.app ? 'app' : 'org');
const RANK: Readonly<Record<AssignmentLevel, number>> = { org: 0, app: 1, 'app-role': 2 };

/** One design per place: `Lead` for everyone, `Sales.Lead`, `Sales.Lead.manager`. */
export const assignmentName = (a: Pick<PageAssignmentBody, 'app' | 'role' | 'pageOrSobjectType'>): string => [a.app, a.pageOrSobjectType, a.role].filter(Boolean).join('.');

/** The most specific assignment wins. Null: the object's own default page opens. */
export function assignedPage(assignments: readonly PageAssignmentBody[], { target, app, role }: PageRequest): string | null {
  const fitting = assignments.filter((a) => a.pageOrSobjectType === target && (a.formFactor ?? 'Large') === 'Large' && (!a.app || a.app === app) && (!a.role || a.role === role));
  return fitting.sort((a, b) => RANK[levelOf(b)] - RANK[levelOf(a)])[0]?.page ?? null;
}

/** Where a page is used, for the Activation window. */
export const assignmentsOf = (assignments: readonly PageAssignmentBody[], page: string): Readonly<Record<AssignmentLevel, readonly PageAssignmentBody[]>> => {
  const own = assignments.filter((a) => a.page === page);
  const at = (level: AssignmentLevel): readonly PageAssignmentBody[] => own.filter((a) => levelOf(a) === level);
  return { org: at('org'), app: at('app'), 'app-role': at('app-role') };
};
