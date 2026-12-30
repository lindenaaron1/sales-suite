// The only file of this folder that differs between the programs that use it.
export const product = {
  name: 'sales-suite',
  title: 'Sales Suite',
  port: 4620,
  repository: 'https://github.com/lindenaaron1/sales-suite',
  /** Closing the window while data is loading keeps the program running as a small icon. */
  staysWhileBusy: false,
  /** 'server': the running server makes and restores the backup file. 'command': the server's own commands do, each as a program of its own. */
  backup: 'command' as 'server' | 'command',
  /** What in the data folder belongs to the database and goes wherever it goes: the key of its encrypted fields, its attached files, its place in an office. */
  withDatabase: ['field-key', 'files', 'office'] as string[],
  /** What a backup holds, said to the person when it is ready. */
  backupHolds: 'It holds everything in the program: every record, design, file and setting.',
  /**
   * Settings of the database for a normal computer. No helper processes for one question: on Windows starting them takes
   * about a second, longer than reading 100,000 records without them.
   */
  database: { shared_buffers: '128MB', effective_cache_size: '1GB', random_page_cost: '1.1', max_parallel_workers_per_gather: '0' } as Record<string, string>,
}
