import { useMemo } from 'react';
import type { DashboardResult, DashboardRunRequest, DesignListItem, DesignProblem, ReportResult, ReportRunRequest } from '../../../../packages/platform/src/api';
import type { Design, JsonObject } from '../../../../packages/platform/src/contracts';
import type { FolderView } from '../../../../packages/platform/src/folders-api';
import type { Subscription, SubscriptionAnswer, SubscriptionSchedule } from '../../../../packages/platform/src/subscriptions-api';
import { CrmError, withQuery, type Method, type Transport } from '../../sales/api/client';
import { useCrm, useFormCrm, useLoad, type Loaded } from '../../sales/api/context';
import { createBuilderApi } from '../api/client';
import type { ReportTypeFields, ReportTypeInfo } from './model/fields';

export type { DashboardResult, DashboardRunRequest, DesignListItem, ReportResult, ReportRunRequest };
export type ReportItemKind = 'report' | 'dashboard';
export type ItemFolder = FolderView;

const seg = encodeURIComponent;
export const isMissingRoute = (error: unknown): boolean => error instanceof CrmError && error.status === 404;

export function createReportApi(send: Transport) {
  const call = async <T>(method: Method, path: string, body?: unknown): Promise<T> => (await send({ method, path, ...(body !== undefined && { body }) })).data as T;
  const ask = async <T>(path: string, body: unknown): Promise<T> => (await send({ method: 'POST', path, body, repeatable: true })).data as T;
  return {
    list: (kind: ReportItemKind) => call<readonly DesignListItem[]>('GET', kind === 'report' ? '/reports' : '/dashboards'),
    design: (name: string) => call<Design>('GET', `/reports/${seg(name)}/design`),
    /** Puts it among the person's recent ones. */
    viewed: (kind: ReportItemKind, name: string) => ask<unknown>(`/${kind === 'report' ? 'reports' : 'dashboards'}/${seg(name)}/viewed`, {}),
    run: (request: ReportRunRequest) => ask<ReportResult>('/reports/run', request),
    fields: (type: string) => call<ReportTypeFields>('GET', `/report-types/${seg(type)}`),
    dashboard: (name: string, { filters = [] }: DashboardRunRequest = {}) => call<DashboardResult>('GET', withQuery(`/dashboards/${seg(name)}`, { filters: filters.some((f) => f !== null) ? filters.map((f) => f ?? '').join(',') : null })),
    folders: (kind: ReportItemKind) => call<readonly ItemFolder[]>('GET', `/report-folders/${kind}`),
    /** The person's own; nobody else's can be asked for. */
    subscriptions: () => call<readonly Subscription[]>('GET', '/subscriptions'),
    subscription: (kind: ReportItemKind, name: string) => call<SubscriptionAnswer>('GET', `/subscriptions/${kind}/${seg(name)}`),
    subscribe: (kind: ReportItemKind, name: string, schedule: SubscriptionSchedule) => call<SubscriptionAnswer>('PUT', `/subscriptions/${kind}/${seg(name)}`, schedule),
    unsubscribe: (kind: ReportItemKind, name: string) => call<SubscriptionAnswer>('DELETE', `/subscriptions/${kind}/${seg(name)}`),
    refresh: (name: string, request: DashboardRunRequest = {}) => ask<DashboardResult>(`/dashboards/${seg(name)}/refresh`, request),

    /** From here on only for people with the App Builder. */
    types: () => call<readonly ReportTypeInfo[]>('GET', '/builder/report-types'),
    validate: async (kind: ReportItemKind, body: JsonObject) => (await ask<{ readonly problems: readonly DesignProblem[] }>('/builder/reports/validate', { kind, body })).problems,
    /** The numbers of a dashboard that is not saved; nothing is kept. */
    preview: (body: JsonObject, request: DashboardRunRequest = {}) => ask<DashboardResult>('/builder/dashboards/preview', { body, ...request }),
    designs: createBuilderApi(send),
  };
}
export type ReportApi = ReturnType<typeof createReportApi>;

/** Works in Sales and in the Builder. */
export function useReportApi(): ReportApi {
  const { send } = useCrm();
  return useMemo(() => createReportApi(send), [send]);
}
/** For a window that saves (useFormCrm). */
export function useFormReportApi(): ReportApi {
  const { send } = useFormCrm();
  return useMemo(() => createReportApi(send), [send]);
}

export function useFolders(kind: ReportItemKind): Loaded<readonly ItemFolder[]> {
  const api = useReportApi();
  return useLoad(`folders ${kind}`, () => api.folders(kind));
}

export const useFields = (type: string | null): Loaded<ReportTypeFields> => {
  const api = useReportApi();
  return useLoad(type ? `report-fields ${type}` : null, () => api.fields(type!));
};
