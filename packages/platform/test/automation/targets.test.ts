import { expect, it } from 'vitest';
import { ElementFault, store } from '../../src/automation/advance.js';

it('the record that started an automation never stands for another one while it runs, also in a version that was switched on before this was checked', () => {
  for (const path of ['$Record', '$record', '$Record.Id', '$Record.id', '$Record.Owner.Name']) expect(() => { store({} as never, path, 'x'); }, path).toThrow(ElementFault);
});
