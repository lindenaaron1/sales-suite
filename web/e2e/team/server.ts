import { createHash, X509Certificate } from 'node:crypto';
import { request } from 'node:http';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser } from '@playwright/test';
import { makeCertificate } from '../../../apps/sales/src/server/office/certificate';
import { newInstallation, Program, removeInstallation } from '../support/server';

const HOST = 'suite.example.com';
export const ADDRESS = `https://${HOST}`;

/** What the web server in front of a team's server does: it takes https and passes every request on as it is, with where it came from. Only this computer reaches it. */
async function inFront(program: Program): Promise<{ readonly server: Server; readonly port: number; readonly key: string }> {
  const { pem } = await makeCertificate();
  const server = createServer({ key: pem, cert: pem }, (asked, answer) => {
    const inside = request({
      host: '127.0.0.1', port: program.port, method: asked.method, path: asked.url,
      headers: { ...asked.headers, 'x-forwarded-for': asked.socket.remoteAddress ?? '', 'x-forwarded-proto': 'https', 'x-forwarded-host': HOST },
    }, (given) => {
      answer.writeHead(given.statusCode ?? 502, given.headers);
      given.pipe(answer);
      given.on('error', () => answer.destroy());
    });
    inside.on('error', () => { if (answer.headersSent) answer.destroy(); else answer.writeHead(502).end(); });
    // A page that is closed waits for nothing any more.
    answer.on('close', () => inside.destroy());
    asked.pipe(inside);
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const key = createHash('sha256').update(new X509Certificate(pem).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  return { server, port: (server.address() as AddressInfo).port, key };
}

/** A new server for a team, as it runs on the internet, and a browser that finds its name on this computer. Neither listens on the network. */
export class TeamServer {
  private constructor(readonly program: Program, readonly browser: Browser, private readonly front: Server) {}

  static async start(): Promise<TeamServer> {
    const installation = await newInstallation();
    let program: Program | null = null;
    let front: Server | null = null;
    try {
      program = await Program.start(installation, { TEAM_SERVER: '1', PUBLIC_ADDRESS: ADDRESS });
      const { server, port, key } = await inFront(program);
      front = server;
      const browser = await chromium.launch({
        channel: process.env['CI'] ? undefined : 'chrome',
        // The browser takes this one certificate and no other, and finds no other name.
        args: ['--no-proxy-server', `--host-resolver-rules=MAP ${HOST} 127.0.0.1:${port}, MAP * ~NOTFOUND`, `--ignore-certificate-errors-spki-list=${key}`],
      });
      return new TeamServer(program, browser, server);
    } catch (error) {
      front?.close();
      await program?.stop();
      await removeInstallation(installation);
      throw error;
    }
  }

  async stop(): Promise<void> {
    await this.browser.close();
    this.front.closeAllConnections();
    await new Promise<void>((resolve) => { this.front.close(() => resolve()); });
    await this.program.stop();
    await removeInstallation(this.program.installation);
  }
}
