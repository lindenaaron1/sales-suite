/**
 * Automations did more than one save may cost. Nothing can catch it: no fault path, and no second try record
 * by record, which would only do the same work again. The outermost automation turns it into its failure.
 */
export class LimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LimitError';
  }
}
