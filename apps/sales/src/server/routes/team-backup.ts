import { Refusal } from '@sales-suite/app-builder';
import type { OfficeView } from '@sales-suite/platform/team-api';
import { BackupProblem } from '../backup/format.js';
import { mayBackUp, officeView } from '../backup/in-a-team.js';
import { routesFor, type SalesCall } from '../http/route.js';

function onlyAdmins({ user }: SalesCall): void {
  if (!mayBackUp(user)) throw new Refusal(403, 'Only an admin sets up the backups.');
}

/** The daily backup. A backup is never sent over the network and never restored over it: it lies in a folder, and the command or the installed program puts it back. */
export const teamBackupRoutes = routesFor('data', [
  {
    method: 'PUT', path: '/team/backup', need: 'admin',
    async run(call: SalesCall): Promise<OfficeView> {
      onlyAdmins(call);
      const { core, body } = call;
      await core.backups.change({ folder: body.textOrNull('folder', 1000), hour: body.int('hour', { min: 0, max: 23 }), keep: body.int('keep', { min: 1, max: 3650 }) });
      return officeView(core);
    },
  },
  {
    method: 'POST', path: '/team/backup/now', need: 'admin',
    async run(call: SalesCall): Promise<OfficeView> {
      onlyAdmins(call);
      const { core } = call;
      if (!(await core.backups.isOn())) throw new Refusal(409, 'Choose a folder for the backups first.');
      // What went wrong is part of the answer, as the last backup.
      await core.backups.make().catch((error: unknown) => { if (!(error instanceof BackupProblem)) throw error; });
      return officeView(core);
    },
  },
]);
