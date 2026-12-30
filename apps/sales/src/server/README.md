# The server

One Fastify process. It answers under `/api/crm`, and gives the built pages for every other address. It is thin: it checks
what is sent, calls the engines in `packages/platform`, and shapes the answer as `packages/platform/src/api.ts` says. The
App Builder's own routes are in `apps/app-builder/src`. Every route with its purpose: `docs/API.md`.

| Folder | What |
|---|---|
| `core/` | Everything one server holds: engines, connections, the owner, the rules that hold on every save |
| `http/` | The server itself: who may reach it, what an AI program may do (`ai-routes.ts`), errors, uploads, the pages |
| `routes/` | One file per area. `routes/index.ts` lists them all |
| `backup/` | The backup of everything: written, checked, restored; the commands and the daily one. Its README describes the file |
| `calendar/`, `campaigns/`, `data/`, `files/`, `flows/`, `intelligence/`, `lists/`, `notes/`, `pages/`, `records/`, `subscriptions/` | What the routes call |
| `migrations/` | The server's own tables (`crm_...`) |
| `../jobs/` | What runs by the clock inside the server: automations on a schedule, subscriptions, the weekly export, the daily backup, emptying the bins |
| `../seed/` | Puts the designs of `apps/sales/seed` into the database |

## Good to know

- There is one person, "Owner", with every right, and no sign-in. So the server listens on 127.0.0.1, and answers only
  requests whose `Host`, and `Origin` when there is one, are its own address.
- Nothing is sent to anybody. An e-mail from the program, an automation or a subscription is written down
  (`core/not-sent.ts`), and the page "Written E-Mails" shows it.
- Requests of the AI connection carry `x-ai: 1`. They may only use the routes that `http/ai-routes.ts` lists for the
  position of the switch; every other route is refused. A test walks through every route.
- A design that a person changed is never overwritten by a new version of the program, and one that a person deleted does
  not come back.

## Settings (environment variables)

| Name | What | When missing |
|---|---|---|
| `DATABASE_URL` | PostgreSQL 16 | does not start |
| `DATA_FOLDER` | The key of encrypted fields, files, imports and exports. Keep it together with the database: without the key encrypted fields can't be read | `data` |
| `BACKUP_FOLDER` | Where the daily backups go. Then the pages can't choose another folder | chosen on the page of the team |
| `TEAM_SERVER` | `1`: a team reaches this server over the internet. A team that is restored here signs in that way | no |
| `HOST`, `PORT` | Where it listens | `127.0.0.1`, `4620` |
| `WEB_FOLDER` | The built pages | `../web` beside the server |
| `DESKTOP_TOKEN` | Secret: what `POST /api/shutdown` must bring along | nobody can stop it that way |
| `MCP_NODE`, `MCP_SCRIPT` | How an AI program starts the connection, for the settings page | this Node and the `mcp.mjs` of `npm run build`; in a container, or without that file, the page shows the command for Docker |

## Commands

`node server.mjs backup <file.zip>`, `check <file.zip>` and `restore <file.zip>`, with the same settings as the server. A backup can be made while the
server runs; for a restore it must be stopped. They end with 0 when it worked and say everything else in plain sentences.

## Tests

`npx vitest run --root apps/sales`. In memory, or on a real server when `TEST_DATABASE_URL` names one on this computer.
`npm run test:built` tries the built program: it needs `npm run build:server` first, and `TEST_DATABASE_URL`.
