/** What may be done with the reports or dashboards of a folder. `manage`: also rename and delete the folder. */
export type FolderLevel = 'view' | 'edit' | 'manage';

/** GET /report-folders/:kind, where kind is `report` or `dashboard`. */
export interface FolderView {
  readonly name: string;
  readonly label: string;
  /** A User id. */
  readonly createdBy: string;
  readonly level: FolderLevel;
}

