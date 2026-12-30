import type { ReactNode } from 'react';

/** One label and value of a block in a related list. */
export const Term = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => <><dt className="slds-truncate" title={label}>{label}:</dt><dd>{children}</dd></>;
