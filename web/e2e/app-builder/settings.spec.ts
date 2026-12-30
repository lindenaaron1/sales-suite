import { expect, settled, shot, test, type Page } from '../support/test';

/** The page for the AI with an answer of the server that names this command. */
async function aiPage(page: Page, command: { readonly node: string; readonly script: string } | null): Promise<void> {
  await page.route('**/api/crm/ai', (route) => route.fulfill({ json: { mode: 'build', lastUsed: null, command } }));
  await page.goto('/settings/ai');
  await settled(page);
  await page.getByText('Claude Code', { exact: true }).click();
}

test('the line for the AI fits the computer and the way Sales Suite was started', async ({ page }) => {
  await aiPage(page, null);
  await expect(page.getByText(/claude mcp add --scope user .*docker exec -i sales-suite/)).toBeVisible();
  await expect(page.getByText(/If you started it without Docker/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'the AWS guide' })).toBeVisible();
  await shot(page, 'ai-docker');
  await page.unroute('**/api/crm/ai');
  await aiPage(page, { node: 'C:\\Program Files\\nodejs\\node.exe', script: 'C:\\Sales Suite\\dist\\mcp.mjs' });
  await expect(page.getByText(/claude mcp add --scope user .*Program Files.*node\.exe.*mcp\.mjs/)).toBeVisible();
  await expect(page.getByText(/If you started it without Docker/)).toHaveCount(0);
  await shot(page, 'ai-without-docker');
});
