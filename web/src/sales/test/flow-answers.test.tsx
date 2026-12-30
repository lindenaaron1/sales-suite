// @vitest-environment jsdom
import { act, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { box, crmWith, draw, type, wait } from '../../../test/dom';
import { FlowBody, useFlow } from '../record/FlowScreens';

describe('an automation on a record page', () => {
  it('keeps what was typed when the record changes meanwhile', async () => {
    let starts = 0;
    let setStage: (stage: string) => void = () => undefined;
    const view = { runId: 'x', screen: { name: 's', fields: [{ name: 'Reason', fieldType: 'InputField', dataType: 'String', fieldText: 'Reason' }] }, values: {}, errors: [], choices: {}, canGoBack: false, isLast: true, finished: false };
    function Part() {
      const [stage, set] = useState('Open');
      setStage = set;
      return <FlowBody run={useFlow('Ask', '006000000000001AAA', { stage }, () => undefined)} />;
    }
    await draw(<Part />, crmWith({ flowStart: async () => { starts += 1; return view; } }));
    await type(box('Reason'), 'A long reason');
    await act(async () => setStage('Won'));
    await wait();
    expect([starts, box('Reason').value]).toEqual([1, 'A long reason']);
  });
});
