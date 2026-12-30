import type { ConvertResult } from '../../../../packages/platform/src/api.js';
import { onObject } from '../../../../packages/platform/src/page-engine/index.js';
import { Button, Icon, iconOr, Modal } from '../../ui';
import { objectNamed, useCrm, useLoad, useSession } from '../api/context';
import { useNavigation } from '../nav/context';
import { Answer } from '../ui/Stencil';

/** `shown`: `Account.Phone`, from the design "Lead conversion". Leaving it opens the account. */
export function ConvertedScreen({ result, shown, onClose }: { readonly result: ConvertResult; readonly shown: readonly string[]; readonly onClose: () => void }) {
  const crm = useCrm();
  const session = useSession();
  const { links, go } = useNavigation();
  const made = ([['Account', result.accountId], ['Contact', result.contactId], ['Opportunity', result.opportunityId]] as const).flatMap(([object, id]) => (id ? [{ object, id }] : []));
  const cards = useLoad(result.contactId, () => Promise.all(made.map(({ object, id }) => crm.record(object, id, ['Name', ...onObject(shown, object)]))));
  const leave = (href: string): void => { onClose(); go(href); };
  const account = links.record('Account', result.accountId);
  return (
    <Modal title="Lead Converted" size="medium" onClose={() => leave(account)}
      footer={<><Button onClick={() => leave(links.list('Lead'))}>Go to Leads</Button><Button variant="brand" onClick={() => leave(account)}>Go to Account</Button></>}>
      <div className="dl-converted">
        <h3>Your lead has been converted</h3>
        <Answer of={cards}>{(records) => (
          <div className="dl-converted-cards">
            {records.map((r) => {
              const def = objectNamed(session, r.object);
              const rest = onObject(shown, r.object).filter((f) => f !== 'Name');
              return (
                <article key={r.id} className="slds-card" aria-label={def?.label}>
                  <div className="dl-converted-kind"><Icon name={iconOr(def?.icon)} size="small" />{def?.label}</div>
                  <a href={links.record(r.object, r.id)} onClick={(e) => { e.preventDefault(); leave(links.record(r.object, r.id)); }}>{r.display['Name']}</a>
                  {rest.map((f) => r.display[f] && <div key={f} className="dl-none slds-truncate">{r.display[f]}</div>)}
                </article>
              );
            })}
          </div>
        )}</Answer>
      </div>
    </Modal>
  );
}
