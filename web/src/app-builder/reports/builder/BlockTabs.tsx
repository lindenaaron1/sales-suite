import type { JsonObject } from '../../../../../packages/platform/src/contracts';
import { text } from '../../../../../packages/platform/src/reports/body';
import { Button, ButtonIcon, Input } from '../../../ui';
import { blockIdOf, blocksOf, changePart, MOST, put, removeBlock } from '../model/report';

export interface BlockTabsProps {
  readonly body: JsonObject;
  readonly block: number;
  readonly disabled: boolean;
  readonly onBlock: (block: number) => void;
  readonly onAdd: () => void;
  readonly onChange: (body: JsonObject, key?: string) => void;
}
/** The blocks of a joined report: the columns and filters below belong to the one that is chosen. */
export function BlockTabs({ body, block, disabled, onBlock, onAdd, onChange }: BlockTabsProps) {
  const blocks = blocksOf(body);
  const nameOf = (b: JsonObject, i: number): string => text(b['name']) ?? blockIdOf(b, i);
  const now = blocks[block];
  return (
    <section className="rp-section" aria-label="Blocks">
      <div className="rp-section-head"><h3>Blocks</h3>{disabled ? null : <Button disabled={blocks.length >= MOST.blocks} onClick={onAdd}>Add Block</Button>}</div>
      <div className="rp-block-tabs">{blocks.map((b, i) => <button key={blockIdOf(b, i)} type="button" className="rp-block-tab" aria-pressed={i === block} title={nameOf(b, i)} onClick={() => onBlock(i)}>{blockIdOf(b, i)}: {nameOf(b, i)}</button>)}</div>
      {now && !disabled ? (
        <div className="rp-add-line">
          <Input label="Block Name" value={text(now['name']) ?? ''} maxLength={80} onChange={(name) => onChange(changePart(body, block, (p) => put(p, 'name', name)), `block ${block}`)} />
          <ButtonIcon icon="utility:delete" label="Remove Block" variant="border-filled" disabled={blocks.length < 2} onClick={() => { onBlock(Math.max(0, block - 1)); onChange(removeBlock(body, block)); }} />
        </div>
      ) : null}
    </section>
  );
}
