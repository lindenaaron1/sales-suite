# Build your own CRM by talking

**1. Before you start.** Open Sales Suite. The AI must run **on this computer**, not on the web or a phone.

**2. Connect your AI.** **Settings**, **AI connection** shows each step and what to copy. The steps are the makers' own, not tried by us; we tried the talk, with Claude Code. **In a team**, make your key there first; the copied lines hold it. Claude Desktop asks for `SALES_SUITE_KEY` and, for a server, `SALES_SUITE_URL`.

| Your AI | What to do |
|---|---|
| Claude Desktop ([help](https://support.claude.com/en/articles/10949351)) | Download [`sales-suite.mcpb`](https://github.com/lindenaaron1/sales-suite/releases/latest/download/sales-suite.mcpb). Settings, Desktop app, Manage beside Extensions, Advanced settings, Install Extension, the file. |
| ChatGPT app, Codex ([help](https://learn.chatgpt.com/docs/extend/mcp)) | Settings, MCP servers, Add server: `sales-suite`, STDIO, the copied command, Save, Restart. Or the copied `codex mcp add` line in a terminal. |
| Gemini: Antigravity ([help](https://antigravity.google/docs/mcp)) | Settings, General, Interface Layout: Software Engineering (if it is there). Plugins, Installed, MCP Servers, Copy Config File Path. Open that file, paste the copied text, save. Three dots beside sales-suite, Restart. |
| Claude Code ([help](https://code.claude.com/docs/en/mcp)) or Grok Build ([help](https://docs.grok.com/build/features/mcp-servers)) | Run the copied line (`claude mcp add` or `grok mcp add`) in a terminal, then type `claude` or `grok` there. Claude Code needs a paid plan. |

**3. Check it.** In a new chat type: **Use sales-suite and list my apps.** It answers: Sales.

**4. Talk.** Type: **Use sales-suite and help me build my own CRM.** For example:

- **AI:** What does your business do? **You:** Landscaping. Two crews.
- **AI:** What do you note for a call? Name, phone, address? **You:** Yes. And the gate code.
- **AI:** Your steps: Estimate, Scheduled, Done, Paid? **You:** Yes. We forget to call back.
- **AI:** I remind you three days after each estimate. Right? **You:** Yes, go.

**5. Or say more at once:**

> Use sales-suite. My business is [what you do]. I keep track of [for example properties, estimates, crews]. My steps from first contact to paid are [your steps]. Every week I want to see [numbers]. Ask me what else you need, then build it with me part by part.

Later: "Put the phone number at the top." "Call these Jobs." "Undo that." "Go on where we stopped."

**6. Good to know.** What it builds can go back to an earlier version; what it deletes stays in the recycle bin. At the **bell** you are asked before a change of a field takes values, formatting or links out of records, before an object with records or a field with values is deleted, and before more than 100 records an hour are changed. Only you switch on automations that delete records, change others than the one just saved, or write by a schedule. It gets records only if you allow it; what it reads goes to its maker. What it writes over stays in the record's history. The copied lines hold your key: show nobody. An AI that runs commands reaches your whole computer: let it ask first.
