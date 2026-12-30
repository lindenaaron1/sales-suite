import { expect, onServer, saveDesign, settled, shot, test } from '../support/test';
import { open, openPage, palette, toolbar } from '../app-builder/helpers';

// The page "AI connection", and pages that follow what an AI builds.
test.use({ start: 'empty', own: true, permissions: ['clipboard-read', 'clipboard-write'] });

test('Build with AI: the switch, the steps for each AI, Connected as soon as it called, and the words to type', async ({ page, program }) => {
  await open(page);
  await page.getByRole('button', { name: 'Build with AI' }).click();
  await expect(page).toHaveURL(/\/settings\/ai$/);
  await settled(page);
  // The switch has three positions, and starts at "Build only".
  const position = page.getByRole('radio', { name: /^(Off|Build only|Build and records)/ });
  await expect(position).toHaveCount(3);
  await expect(position.nth(1)).toBeChecked();
  await expect(page.getByText('Through this connection it sees no records.')).toBeVisible();
  const choose = (label: string): Promise<void> => page.locator('label').filter({ hasText: new RegExp(`^${label}`) }).click();
  await choose('Off');
  await expect(page.getByText('The connection is off. Choose "Build only" to connect your AI.')).toBeVisible();
  await shot(page, 'ai-off');
  expect((await program.ask('GET', '/apps/own', undefined, { 'x-ai': '1' })).status).toBeGreaterThanOrEqual(400);

  await choose('Build only');
  const steps = page.getByRole('list').filter({ has: page.getByRole('listitem') }).and(page.locator('.st-steps')).getByRole('listitem');
  await expect(steps).toHaveCount(3);
  const clipboard = (): Promise<string> => page.evaluate(() => navigator.clipboard.readText());
  for (const [ai, copy, text] of [
    ['Claude Desktop', 'Copy the question', /^Use sales-suite and list my apps\.$/],
    ['Claude Code', 'Copy the line', /^claude mcp add --scope user sales-suite ("--"|--) \S.*mcp/],
    ['ChatGPT', 'Copy the name', /^sales-suite$/],
    ['Gemini', 'Copy the text', /"mcpServers"/],
    ['Grok', 'Copy the line', /^grok mcp add sales-suite ("--"|--) \S.*mcp/],
  ] as const) {
    await page.locator('label').filter({ hasText: new RegExp(`^${ai}$`) }).click();
    await expect(steps).toHaveCount(3);
    await page.getByRole('button', { name: copy, exact: true }).first().click();
    await expect(page.getByText('Copied', { exact: true })).toBeVisible();
    expect(await clipboard()).toMatch(text);
    if (ai === 'Gemini') {
      await expect(steps.nth(0)).toContainText('If you see no MCP Servers there, first open Settings, General, Interface Layout and choose Software Engineering.');
      await expect(steps.nth(1)).toContainText('Put this text in the file and save it. Back in Antigravity, choose the three dots beside sales-suite, then Restart.');
    }
    if (ai === 'ChatGPT') {
      // One box each: a path without the quotation marks that a terminal needs.
      await page.getByText('There is a box of its own for arguments').click();
      await page.getByRole('button', { name: 'Copy only the command' }).click();
      await expect.poll(clipboard).not.toBe('sales-suite');
      const command = await clipboard();
      await page.getByRole('button', { name: 'Copy argument 1' }).click();
      await expect.poll(clipboard).not.toBe(command);
      expect(`${command}${await clipboard()}`).not.toMatch(/["']/);
      await expect(steps.nth(2)).toContainText('choose Codex in the same app');
    }
    await shot(page, `ai-${ai.replace(' ', '-').toLowerCase()}`);
  }
  await expect(page.getByText(/^Waiting for your AI/)).toBeVisible();

  // Its first call, as the connection sends it.
  expect((await program.ask('GET', '/apps/own', undefined, { 'x-ai': '1', 'x-ai-client': 'Test Program' })).status).toBe(200);
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await expect(page.getByText(/^Last used by Test Program at /)).toBeVisible();
  await page.getByRole('button', { name: 'Copy the sentence' }).click();
  expect(await clipboard()).toBe('Use sales-suite and help me build my own CRM.');
  await shot(page, 'ai-connected');
  await page.reload();
  await settled(page);
  await expect(page.locator('input[type=radio]:checked')).toHaveCount(2);
  await choose('Build and records');
  await expect.poll(async () => (await program.call<{ mode: string }>('GET', '/ai')).mode).toBe('records');
});

test('an open page of Sales shows a changed design by itself, and what somebody types there stays', async ({ page, program }) => {
  const { id } = await program.call<{ id: string }>('POST', '/records/Lead', { values: { LastName: 'Quill', Company: 'Quill Pens' } });
  await page.goto(`/sales/r/Lead/${id}/view`);
  await settled(page);
  const { body } = (await onServer(page, 'field', 'Lead.Industry'))!;
  await saveDesign(program, 'field', 'Lead.Industry', 'Line of Business', { ...body, label: 'Line of Business' });
  await expect(page.getByText('Line of Business', { exact: true }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Edit Title' }).click();
  await page.getByRole('textbox', { name: 'Title' }).fill('Half a wor');
  await saveDesign(program, 'field', 'Lead.Industry', 'Trade', { ...body, label: 'Trade' });
  await page.waitForTimeout(3_000);
  const title = page.getByRole('textbox', { name: 'Title' });
  await expect(title).toHaveValue('Half a wor');
  await expect(title).toBeFocused();
  await page.keyboard.type('d');
  await expect(title).toHaveValue('Half a word');
  await shot(page, 'refresh-while-typing');
  await page.locator('.dl-edit-footer').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Trade', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Half a word').first()).toBeVisible();
});

test('the App Builder follows too: a page that was not touched is read again, a changed one asks', async ({ page, program }) => {
  await openPage(page);
  const { label, body } = (await onServer(page, 'page', 'Lead_Record_Page'))!;
  const named = async (text: string): Promise<void> => { await saveDesign(program, 'page', 'Lead_Record_Page', text, { ...body, masterLabel: text }); };
  await named('Lead page of the AI');
  await expect(page.getByText('Lead page of the AI').first()).toBeVisible();
  await palette(page, 'Rich Text').focus();
  await page.keyboard.press('Enter');
  await expect(toolbar(page, 'Save')).toBeEnabled();
  await named(`${label} again`);
  await expect(page.getByText(/changed (somewhere else|elsewhere|by)/i).first()).toBeVisible();
  await expect(page.locator('.lb-canvas-page').getByRole('group', { name: 'Rich Text', exact: true })).toHaveCount(1);
  await shot(page, 'builder-changed-elsewhere');
});
