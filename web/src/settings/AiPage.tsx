import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AiMode, AiView } from '../../../packages/platform/src/api.js';
import { messageOf } from '../sales/api/client';
import { Copy } from '../team/Copy';
import { useTeamMode } from '../team/store';
import { Card, formatDateTime, Icon, InlineAlert, Input, RadioGroup, Spinner, useArea } from '../ui';
import { addLine, configPart, configText, CONNECTION, DESKTOP_FILE, FIRST_WORDS, GUIDE, isWindows, KEY, lineOf, partsOf, SERVER_GUIDE, toldLine, toldOf, type Told } from './commands';
import { thisComputer } from './api';
import type { SettingsPageProps } from './Settings';
import { AllKeys, MyKeys } from './team/AiKeys';

const WRITES = 'What it writes over in a record stays in the history of that record.';
const READS = 'It reads what you see yourself, also a field that is stored encrypted when you see it whole. What it reads is sent to the company that runs it.';
const MODES: readonly { readonly value: AiMode; readonly label: string; readonly description: string }[] = [
  { value: 'off', label: 'Off', description: 'No AI can use Sales Suite.' },
  { value: 'build', label: 'Build only', description: 'The AI can make and change apps, pages, fields, automations and reports. Through this connection it sees no records.' },
  { value: 'records', label: 'Build and records', description: `The AI can also read, make and change records. ${WRITES} ${READS}` },
];
const PROGRAMS = [
  { value: 'claude-desktop', label: 'Claude Desktop' }, { value: 'claude-code', label: 'Claude Code' }, { value: 'chatgpt', label: 'ChatGPT' }, { value: 'gemini', label: 'Gemini' }, { value: 'grok', label: 'Grok' },
] as const;
/** For somebody whose role doesn't build: the AI can't either. */
const NO_BUILDING: typeof MODES = [
  { value: 'off', label: 'Off', description: 'No AI can use Sales Suite.' },
  { value: 'records', label: 'Records', description: `The AI can read, make and change the records you may. ${WRITES} ${READS}` },
];
type Program = (typeof PROGRAMS)[number]['value'];
/** The setting that remembers which AI was picked. */
const PICKED = 'ai-program';
const LOOK_EVERY_MS = 3_000;
/** Stands in the lines until a key was made on this page: the program shows each one only once. */
const YOUR_KEY = 'YOUR-KEY';
const TEST_WORDS = 'Use sales-suite and list my apps.';

export function AiPage(props: SettingsPageProps) {
  const { api, session, allowed } = props;
  const mode = useTeamMode();
  const [key, setKey] = useState<string | null>(null);
  const [script, setScript] = useState('');
  /** `undefined` until this computer has answered. */
  const [here, setHere] = useState<AiView['command'] | undefined>(undefined);
  const { timeZone } = useArea();
  const [view, setView] = useState<AiView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [program, setProgram] = useState<Program>(() => PROGRAMS.find((p) => p.value === session.settings?.[PICKED])?.value ?? 'claude-desktop');
  const [busy, setBusy] = useState(false);
  /** An answer that was asked for before the switch was moved is too old. */
  const turn = useRef(0);

  // The AI calls the program and not this page, so the page looks again until it is closed.
  useEffect(() => {
    let over = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = async (): Promise<void> => {
      const mine = turn.current;
      if (!document.hidden) {
        try {
          const next = await api.ai();
          if (over) return;
          if (mine === turn.current) { setView(next); setError(null); }
        } catch (e) {
          if (over) return;
          setError(messageOf(e));
        }
      }
      timer = setTimeout(() => void look(), LOOK_EVERY_MS);
    };
    void look();
    return () => { over = true; clearTimeout(timer); };
  }, [api]);

  useEffect(() => {
    if (mode !== 'office') return;
    let over = false;
    void thisComputer().then((command) => { if (!over) setHere(command); });
    return () => { over = true; };
  }, [mode]);

  const change = async (mode: AiMode): Promise<void> => {
    turn.current += 1;
    setBusy(true);
    try {
      setView(await api.setAi(mode));
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    }
    setBusy(false);
  };
  const pick = (next: Program): void => {
    setProgram(next);
    // Only a help for the next visit.
    api.keep(PICKED, next).catch(() => undefined);
  };
  if (!view || (mode === 'office' && here === undefined && !error)) return error ? <InlineAlert variant="error">{error}</InlineAlert> : <div className="st-wait"><Spinner /></div>;
  const used = view.lastUsed;
  const builds = allowed.program.builder;
  // The paths of another computer are of no use to the person: there the connection is a file they download.
  const command = mode === 'solo' ? view.command : mode === 'office' ? here ?? null : null;
  const away = mode !== 'solo' && command === null;
  const told: Told = mode === 'solo' ? {} : toldOf(key ?? YOUR_KEY, window.location.origin);
  const windows = isWindows(command, navigator.userAgent);
  const parts = away ? ['node', script.trim() || (windows ? 'C:\\sales-suite\\server\\mcp.mjs' : '/Users/you/sales-suite/server/mcp.mjs')] : partsOf(command);
  return (
    <div className="st-cards">
      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
      <Card>
        <div className="st-form">
          <p>Connect the AI you already use, and have it build your own CRM by simply talking it through. It works with the plan you have there; only Claude Code needs a paid one. {mode === 'solo' ? 'Sales Suite needs no key and costs nothing.' : 'It costs nothing here. The AI works in your name, with a key of your own, and never sees or does more than you may.'}</p>
          <RadioGroup label="What may your AI do here?" options={builds || view.mode === 'build' ? MODES : NO_BUILDING} value={view.mode} disabled={busy} onChange={(mode) => void change(mode)} />
          {used ? <p className="lb-weak">Last used by {used.client} at {formatDateTime(used.at, timeZone)}.</p> : null}
          <p><a href={GUIDE} target="_blank" rel="noreferrer">Read the one-page guide</a></p>
        </div>
      </Card>
      {/* Also while the connection is off: a key can be cancelled at any time. */}
      {mode === 'solo' ? null : <MyKeys {...props} onKey={setKey} />}
      {view.mode === 'off' ? <InlineAlert variant="info">The connection is off. Choose "{builds ? 'Build only' : 'Records'}" to connect your AI.</InlineAlert> : (
        <>
          <Card title="Connect your AI" icon="standard:connected_apps">
            <div className="st-form">
              <RadioGroup look="button" label="Which AI do you use?" options={PROGRAMS} value={program} onChange={pick} />
              <p className="lb-weak">The AI has to run in a program on this computer. The web pages and phone apps of these AIs can't reach it.</p>
              {away && program !== 'claude-desktop' ? (
                <>
                  <p>Once, on your computer: install Node.js 22 or newer. Then <a href={DESKTOP_FILE}>download sales-suite.mcpb</a>, change the end of its name to .zip, and unpack it in a folder. The file mcp.mjs is inside, in the folder "server".</p>
                  <Input label="Where is mcp.mjs now? Type the whole path" value={script} onChange={setScript} placeholder={windows ? 'C:\\sales-suite\\server\\mcp.mjs' : '/Users/you/sales-suite/server/mcp.mjs'} />
                </>
              ) : null}
              {mode !== 'solo' && key === null ? <p className="lb-weak">Where it says {YOUR_KEY}, put your key. When you make a new one above, it stands here by itself.</p> : null}
              {view.command === null && mode === 'solo' && program !== 'claude-desktop' ? <ServerNote /> : null}
              {mode === 'solo' ? null : <InlineAlert variant="info">What you copy below holds your key. Whoever reads it can do what your AI may do. Make a new key and cancel this one if somebody saw it.</InlineAlert>}
              <ol className="st-steps">{stepsOf(program, parts, windows, told).map((step, i) => <li key={`${program} ${i}`}>{step}</li>)}</ol>
              {view.command === null && mode === 'solo' ? <p className="lb-weak">These lines are for Sales Suite in Docker, in a container with the name "sales-suite". If you started it without Docker, run "npm run build", start it again, and look here once more.</p> : null}
            </div>
          </Card>
          <div role="status">
            {used ? (
              <Card className="st-connected">
                <p className="st-connected-line"><Icon name="utility:success" size="small" variant="inherit" /><strong>Connected</strong></p>
                <p>Now type this in your AI. It asks you a few questions, and then it builds:</p>
                <Copy text={FIRST_WORDS} label="Copy the sentence" words />
              </Card>
            ) : <p className="st-waiting"><Spinner size="x-small" label="Waiting for your AI" />Waiting for your AI. As soon as it has called, you see "Connected" here.</p>}
          </div>
        </>
      )}
      {mode !== 'solo' && allowed.admin ? <AllKeys {...props} /> : null}
    </div>
  );
}

/** In a container the server can't know whether that container is on this computer or on a server far away. */
export function ServerNote() {
  return <InlineAlert variant="info">Does Sales Suite run on a server of your own, such as on AWS? Then the command below can't reach it. Put the one from <a href={SERVER_GUIDE} target="_blank" rel="noreferrer">the AWS guide</a> in its place, or use Claude Desktop, which needs no command.</InlineAlert>;
}

/** What to do in each program, in three steps. */
function stepsOf(program: Program, parts: readonly string[], windows: boolean, told: Told): readonly [ReactNode, ReactNode, ReactNode] {
  const keyed = Object.keys(told).length > 0;
  const test = (first: string, more?: string): ReactNode => <><p>{first}</p><Copy text={TEST_WORDS} label="Copy the question" words /><p className="lb-weak">It should answer with the names of your apps. At the beginning there is one: Sales.</p>{more ? <p className="lb-weak">{more}</p> : null}</>;
  const terminal = <p>Open a terminal. {windows ? 'On Windows: press the Windows key, type "PowerShell" and press Enter.' : 'On a Mac: press Command and Space, type "Terminal" and press Enter.'}</p>;
  const line = (start: string, after = ''): ReactNode => <><p>Copy this line into it and press Enter:</p><Copy text={addLine(start, parts, windows, after)} label="Copy the line" /></>;
  switch (program) {
    case 'claude-desktop': return [
      <><p>Download this file:</p><p><a className="slds-button slds-button_neutral" href={DESKTOP_FILE}>Download sales-suite.mcpb</a></p></>,
      <><p>In Claude Desktop open Settings, then Desktop app, and choose Manage beside Extensions. Choose Advanced settings, then Install Extension, and pick the file you downloaded.</p><p className="lb-weak">In older versions Extensions is directly under Settings.</p>{keyed ? <><p>It asks you for these:</p>{Object.entries(told).map(([name, value]) => <Copy key={name} text={value} label={name === KEY ? 'Copy the key' : 'Copy the address'} />)}</> : null}</>,
      test('Start a new chat in Claude Desktop and ask:', 'Claude Desktop has to stay open while Claude builds. To be asked before each change, choose "Manual" at the message box.'),
    ];
    case 'claude-code': return [terminal, line(keyed ? `claude mcp add ${toldLine(told, '--env', windows)} --scope user` : 'claude mcp add --scope user'), test('Type "claude" in the terminal, press Enter, and ask:')];
    case 'chatgpt': return [
      <><p>In the ChatGPT desktop app open Settings, then MCP servers, and choose Add server. Give it this name, and choose STDIO:</p><Copy text={CONNECTION} label="Copy the name" /></>,
      <>
        <p>Copy this in as the command. Then choose Save, and Restart:</p><Copy text={lineOf(parts, windows)} label="Copy the command" />
        {keyed ? <><p>Under environment variables add {Object.keys(told).length === 1 ? 'this' : 'these'}, the name at the left and the value at the right:</p>{Object.entries(told).map(([name, value]) => <div key={name} className="st-pair"><Copy text={name} label={`Copy the name ${name}`} /><Copy text={value} label={`Copy the value of ${name}`} /></div>)}</> : null}
        <details>
          <summary>There is a box of its own for arguments</summary>
          <p>Then this is the command:</p><Copy text={parts[0]!} label="Copy only the command" />
          <p>And this goes into the arguments, one in each box:</p>{parts.slice(1).map((part, i) => <Copy key={part} text={part} label={`Copy argument ${i + 1}`} />)}
        </details>
        <details><summary>With Codex in a terminal instead</summary><Copy text={addLine('codex mcp add', parts, windows, toldLine(told, '--env', windows))} label="Copy the line for Codex" /></details>
      </>,
      test('Start a new chat and ask:', 'If ChatGPT doesn\'t find it, type /mcp there to see whether it is connected. In a company account a new chat may run in the cloud: choose Codex in the same app and start the chat there. To be asked before each change, choose "Ask for approval" below the message box.'),
    ];
    case 'gemini': return [
      <>
        <p>In Google Antigravity open Plugins, then Installed. Beside MCP Servers choose Copy Config File Path.</p>
        <p className="lb-weak">If you see no MCP Servers there, first open Settings, General, Interface Layout and choose Software Engineering.</p>
        <p>Then open that file. {windows
          ? 'Press the Windows key and R, type "notepad" and a space, paste the path, and press Enter. If Notepad asks whether to make a new file, choose Yes.'
          : 'In Finder choose Go, then Go to Folder, paste the path, and press Enter. Then open the file with TextEdit.'}</p>
      </>,
      <>
        <p>Put this text in the file and save it. Back in Antigravity, choose the three dots beside sales-suite, then Restart.</p><Copy text={configText(parts, told)} label="Copy the text" />
        <details><summary>There is something in the file already</summary><p>Then put only this inside its "mcpServers", with a comma between it and the others:</p><Copy text={configPart(parts, told)} label="Copy the part" /></details>
      </>,
      test('Start a new chat in Antigravity and ask:'),
    ];
    case 'grok': return [terminal, line('grok mcp add', toldLine(told, '-e', windows)), test('Type "grok" in the terminal, press Enter, and ask:', 'Ask it there: the window program of Grok Build doesn\'t read this line.')];
  }
}
