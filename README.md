<p align="center"><img src="web/public/logo.svg" alt="" width="96"></p>

# Sales Suite

**A CRM you can rebuild yourself**, by clicking or by talking to your own AI. Sales Suite is a free program with two parts: **Sales**, a ready app for leads, customers and deals, and the **App Builder** it is made with. Every page, list, field, button and automation in Sales can be changed, and you can build apps of your own.

It runs on your own Windows PC or Mac, for you alone or for a team.
**Build with your AI:** [one page: connect Claude, ChatGPT, Gemini or Grok](AI-GUIDE.md) · **For a team:** [in one office](TEAM-GUIDE-OFFICE.md) or [on AWS](TEAM-GUIDE-AWS.md) · **On a server for yourself:** [one page: AWS guide](AWS-GUIDE.md)

![Sales with made-up records](docs/sales.png)

## What it does

- **Sales:** leads with conversion, accounts, contacts, opportunities with a stage path and a board, tasks, calendar, notes, campaigns, reports and dashboards.
- **App Builder:** pages, objects and fields, list views, automations, buttons, texts, reports, dashboards, apps and tabs. Each change you make there is kept in a history, and you can go back to it. Values that a change took out of your records don't come back. What you delete goes to a recycle bin first.
- **Your own apps:** each app you build and switch on gets its own icon in the strip on the left.
- **Your own AI:** say in everyday words how you work, and your AI builds your version of the program with you, part by part. You use the AI plan you already have.
- **Import and export** as CSV or Excel.
- **Teams**, when you switch them on: everybody signs in, has their own records, and sees what their role allows.

![The App Builder](docs/app-builder.png)

## Install

You need Windows 10 or 11 (64-bit) or a Mac with macOS 13.5 or newer, and 2 GB of free disk space. You don't need Docker or any other program.

| Your computer | Download |
|---|---|
| Windows | [Sales-Suite-Setup.exe](https://github.com/lindenaaron1/sales-suite/releases/latest/download/Sales-Suite-Setup.exe) |
| Mac with Apple silicon (M1 or newer) | [Sales-Suite-mac-arm64.dmg](https://github.com/lindenaaron1/sales-suite/releases/latest/download/Sales-Suite-mac-arm64.dmg) |
| Mac with Intel | [Sales-Suite-mac-x64.dmg](https://github.com/lindenaaron1/sales-suite/releases/latest/download/Sales-Suite-mac-x64.dmg) |

The download is about 140 MB. The first start takes about 15 to 25 seconds, later ones about 4.

The files are not signed with a paid certificate, so your computer warns you the first time. That is expected.

**Windows**
1. Download the file. If Microsoft Edge says that it isn't commonly downloaded, point at the message and choose **...**, **Keep**, **Show more**, **Keep anyway**.
2. Double-click `Sales-Suite-Setup.exe`.
3. If you see "Windows protected your PC", choose **More info**, then **Run anyway**.
4. The program installs for you alone, without administrator rights, and opens.

If **Smart App Control** is switched on, Windows will probably block this program, because it is unsigned, and offers no way past it for a single program. Please don't switch your protection off for this. Use another computer, or the [AWS guide](AWS-GUIDE.md).

**Mac**
1. Double-click the `.dmg` file and drag **Sales Suite** into **Applications**.
2. Double-click **Sales Suite** in Applications. The Mac says it can't check the app. Close the message.
3. Open **System Settings**, **Privacy & Security**, scroll down to **Security** and choose **Open Anyway**. The button is there for about an hour after step 2. The Mac asks once more: choose **Open** and give your Mac password. ([Apple's own page](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac))

To be sure that your file is the real one, compare its SHA-256 with the one in the [release notes](https://github.com/lindenaaron1/sales-suite/releases/latest). Windows: `certutil -hashfile Sales-Suite-Setup.exe SHA256`. Mac: `shasum -a 256 <file>`.

## First steps

1. The strip on the left has two icons: **App Builder** and **Sales**. Open **Sales**.
2. There is one made-up lead, "TEST LEAD (delete me)". Try things with it.
3. Click the round picture at the top right, then **Settings**. Enter your name and e-mail address there, and delete the test lead when you no longer need it.
4. Bring your own list: **Import** on a list page reads a CSV or Excel file.
5. Change something: open the **App Builder** and pick a page, or choose **Build with AI**.

## For a team

Sales Suite starts for you alone, without a sign-in. There are two ways to use it together:

| | In one office | On a server at AWS |
|---|---|---|
| Where the data is | on one of your computers, which has to be on | on a small server of your own |
| Who can reach it | computers in the same private network | anybody with a sign-in, from anywhere |
| Cost | nothing | about $13 a month |
| Guide | [TEAM-GUIDE-OFFICE.md](TEAM-GUIDE-OFFICE.md) | [TEAM-GUIDE-AWS.md](TEAM-GUIDE-AWS.md) |

Everybody signs in with a password and an authenticator app. Admins add people, choose what each role may do, and who sees whose records. You can start in the office and move to a server later, with all your data. The time zone and the currency are the same for the whole team.

Each person connects their own AI program, with a key of their own from **Settings**, **AI connection**. The program gets it as `SALES_SUITE_KEY`, and the address of a team's server as `SALES_SUITE_URL`; Claude Desktop asks for both when you install [`sales-suite.mcpb`](AI-GUIDE.md). An AI works as the person whose key it has, and reaches no more than they do. An admin can cancel anybody's key, and a key stops when its person is switched off or their sign-in is reset.

**What was not tested:** a real AWS account, and an office with several real computers, Macs included.

## Update, back up, remove

- **Update:** in the menu choose **Help**, **Get the newest version**, download the file and install it over the old one. Save what you typed first: the installer closes the program. Your data stays. If you use Claude Desktop, download and install [`sales-suite.mcpb`](AI-GUIDE.md) again too. The program never looks for updates by itself.
- **Back up:** menu **File**, **Back up…** makes one ZIP file with everything: records, files and designs. Keep it safe, because it holds your customers' data. It goes to your Documents folder unless you choose another place; if your computer copies Documents to OneDrive or iCloud, the backup goes there too. **Restore…** reads it back, on Windows and on a Mac alike. Restore only a backup that you made yourself. On a server at AWS a backup is made every day, and one line makes one now or puts one back: [for yourself](AWS-GUIDE.md), step 9, or [for a team](TEAM-GUIDE-AWS.md).
- **Remove:** Windows: open Windows' own **Settings**, **Apps**, **Installed apps**, and choose the three dots beside Sales Suite, then **Uninstall**. Mac: drag the app to the Trash. Your data stays in its folder until you delete that too: `%LOCALAPPDATA%\Sales Suite` on Windows, `~/Library/Application Support/Sales Suite` on a Mac (menu **File**, **Open the data folder**).

## Your data

Everything stays in that folder on your computer. Without team mode the program answers only to your own computer. While it runs, another person who is signed in to the same computer could open it too. It has no tracking and calls no outside service. If you connect an AI, it sees your designs, and it sees your records only when you allow that in **Settings** (the round picture at the top right), **AI connection**. What the AI reads is sent to the company that runs it.

## What it doesn't do

- Its pages need a window at least 1024 pixels wide.
- Without team mode there is no sign-in, so nobody else can open it over a network. Don't try to get around that: switch team mode on.
- It sends no e-mail and makes no calls. An automation that would send something writes down what it would have sent.
- It isn't connected to your mailbox or your phone.

## For developers

Docker: `docker compose up -d --build`, then http://127.0.0.1:4620. That is for one person. The server for a team is [`compose.team.yaml`](compose.team.yaml) with the scripts in [`aws`](aws); `bash aws/test/machine.sh` tries them on a fresh Ubuntu in Docker (about two hours).

Without Docker you need Node.js 22 or newer and PostgreSQL 16:

```
npm ci
npm run build
DATABASE_URL=postgres://user:password@127.0.0.1:5432/database DATA_FOLDER=./data npm start
```

`npm run check` runs the type check, all tests and the build. The parts: [`packages/platform`](packages/platform) (the engines), [`apps/app-builder`](apps/app-builder), [`apps/sales`](apps/sales), [`apps/mcp`](apps/mcp) (the AI connection), [`web`](web) (the pages), [`desktop`](desktop) (the window program). Addresses of the server: [`docs/API.md`](docs/API.md). Security: [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE). Styles and icons come in part from a third-party design system; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), which also names the packages the program is built from.

This is an independent open-source project. It isn't affiliated with, endorsed or supported by any company whose service or data it uses.
