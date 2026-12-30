declare const SALES_SUITE_VERSION: string | undefined;

/** The build puts the version of the top `package.json` here. */
export const VERSION: string = typeof SALES_SUITE_VERSION === 'string' ? SALES_SUITE_VERSION : '0.0.0-source';
