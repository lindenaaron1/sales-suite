import { expect, type Page } from '@playwright/test'
import type { Thing } from './program.js'
// @ts-expect-error a script without types
import { TOOLS, tryAiCommand } from '../../scripts/try-ai-command.mjs'

// What a person does in Sales Suite: one lead, made in the Sales app the way a person makes it.
/** To a page of the program. The window has no fixed address of its own in the tests, so it is taken from the page that is open. */
const go = (page: Page, route: string) => page.goto(new URL(route, page.url()).href)
const settled = async (page: Page) => { await expect(page.locator('.slds-spinner:not(.st-waiting *)')).toHaveCount(0) }
/** The window in which a new lead is typed in. */
const newLead = async (page: Page) => {
  await go(page, '/')
  await page.getByRole('navigation', { name: 'Apps', exact: true }).getByRole('link', { name: 'Sales', exact: true }).click()
  await page.getByRole('navigation', { name: 'Global' }).getByRole('link', { name: 'Leads', exact: true }).first().click()
  await settled(page)
  await page.getByRole('button', { name: 'New', exact: true }).click()
  return page.getByRole('dialog', { name: /New Lead/ })
}

export const thing: Thing = {
  firstStart: null,
  save: async (page, text) => {
    const made = await newLead(page)
    await made.getByLabel('Last Name').fill(text)
    await made.getByRole('textbox', { name: /Company/ }).fill('Example Test Company')
    await made.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByRole('heading', { name: `Lead ${text}`, exact: true })).toBeVisible()
    await settled(page)
  },
  // Asked the way the program's own lists ask.
  // After a restore the page loads anew in its own time: a question that falls into that moment is asked again.
  isThere: async (page, text) => {
    const ask = () => page.evaluate(async (name) => {
      const answer = await fetch('/api/crm/query', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ object: 'Lead', fields: ['LastName'], filters: [{ field: 'LastName', operator: 'equals', value: name }] }) })
      if (!answer.ok) throw new Error(`The list of leads answered ${answer.status}`)
      return ((await answer.json()) as { records: unknown[] }).records.length > 0
    }, text)
    return ask().catch(async (error: unknown) => {
      if (!/Execution context was destroyed/.test(String(error))) throw error
      await page.waitForLoadState()
      return ask()
    })
  },
  // The last name of a new lead, typed and left in its window.
  type: async (page, text) => {
    const field = (await newLead(page)).getByLabel('Last Name')
    await field.click()
    await field.pressSequentially(text)
  },
  typed: async (page, text) => {
    const field = page.getByRole('dialog', { name: /New Lead/ }).getByLabel('Last Name')
    return await field.count() > 0 && await field.inputValue() === text
  },
  ai: {
    line: async (page) => {
      await go(page, '/settings/ai')
      await settled(page)
      await page.locator('label').filter({ hasText: /^Claude Code$/ }).click()
      const line = page.getByLabel('Text to copy').filter({ hasText: /^claude mcp add / })
      await expect(line).toHaveCount(1)
      return (await line.textContent())!
    },
    tried: async (page, parts) => {
      const { tools, apps } = await (tryAiCommand as (parts: string[], more: { name: string }) => Promise<{ tools: string[]; apps: string }>)(parts, { name: 'test-of-the-installed-program' })
      expect(tools).toHaveLength(TOOLS as number)
      expect(apps).toMatch(/\bSales\b/)
      // It was this program that answered: it knows who asked.
      const view = await page.evaluate(async () => (await (await fetch('/api/crm/ai')).json()) as { lastUsed: { client: string } | null })
      expect(view.lastUsed?.client).toBe('test-of-the-installed-program')
    },
  },
  loading: null,
  pdf: null,
  standIn: null,
  outside: null,
}
