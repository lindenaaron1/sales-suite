/** Stands in the window, so that nobody takes an e-mail for sent. */
export const NO_SENDING = 'This program sends no e-mail. What you write is kept on the record and under Settings, Written E-Mails. From there you can copy it into your own e-mail program.';

/** What a person is told after `done` e-mails were written down and `left` could not be. */
export const writtenWords = (done: number, left: number): { readonly title: string; readonly message: string | undefined } => ({
  title: `${done} ${done === 1 ? 'e-mail was' : 'e-mails were'} written down. This program sends no e-mail.`,
  message: left > 0 ? `${left} could not be written down.` : undefined,
});
