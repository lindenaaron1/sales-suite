import type { ReactNode } from 'react';
import { Button, InlineAlert } from '../../ui';

/** Grey shapes while something loads. */
const Bar = ({ width }: { readonly width: string }) => <span className="dl-stencil-bar" style={{ width }} />;

export function Stencil({ rows = 3, columns = 1, label = 'Loading' }: { readonly rows?: number; readonly columns?: number; readonly label?: string }) {
  return (
    <div className="dl-stencil" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="dl-stencil-row">{Array.from({ length: columns }, (_c, c) => <span key={c} className="dl-stencil-cell"><Bar width={c === 0 ? '40%' : '30%'} /><Bar width={['85%', '70%', '92%'][(r + c) % 3]!} /></span>)}</div>
      ))}
    </div>
  );
}

export const CardStencil = ({ rows = 3, columns = 1 }: { readonly rows?: number; readonly columns?: number }) => <div className="slds-card dl-stencil-card"><Stencil rows={rows} columns={columns} /></div>;

export const PageStencil = () => (
  <div className="dl-stack">
    <CardStencil rows={2} columns={6} />
    <div className="dl-row" style={{ gridTemplateColumns: '2fr 1fr' }}><CardStencil rows={10} columns={2} /><CardStencil rows={5} /></div>
  </div>
);

/** Why something could not be loaded, with a way to try it again. */
export const Failed = ({ of }: { readonly of: { readonly error: string | null; readonly reload?: () => void } }) => (
  <InlineAlert variant="error">{of.error}{of.reload && <> <Button variant="base" onClick={of.reload}>Try again</Button></>}</InlineAlert>
);

export interface AnswerProps<T> {
  readonly of: { readonly data: T | null; readonly error: string | null; readonly reload?: () => void };
  readonly wait?: ReactNode;
  readonly children: (data: T) => ReactNode;
}
/** Draws what was loaded, the shapes while it loads, or why it could not be loaded. */
export function Answer<T>({ of, wait = <Stencil />, children }: AnswerProps<T>) {
  if (of.data !== null) return <>{of.error && <Failed of={of} />}{children(of.data)}</>;
  return of.error ? <Failed of={of} /> : <>{wait}</>;
}
