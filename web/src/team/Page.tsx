import { useEffect, type ReactNode } from 'react';
import { Logo } from '../shell/Rail';
import { SfArea } from '../ui';
import './team.css';

/** A page without the strip and the header, for somebody who isn't in the program yet: one card in the middle. */
export function DoorPage({ title, team, lead, children }: { readonly title: string; readonly team?: string | null; readonly lead?: ReactNode; readonly children: ReactNode }) {
  useEffect(() => { document.title = `${title} | Sales Suite`; }, [title]);
  return (
    <SfArea look="builder">
      <main className="tm-door" id="sf-main">
        <div className="tm-door-head"><Logo />{team ? <p className="tm-team">{team}</p> : null}</div>
        <section className="tm-card" aria-labelledby="tm-title">
          <h1 id="tm-title" className="tm-title">{title}</h1>
          {lead ? <div className="tm-lead">{lead}</div> : null}
          {children}
        </section>
      </main>
    </SfArea>
  );
}
