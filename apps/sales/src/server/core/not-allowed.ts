import { Refusal } from '@sales-suite/app-builder';

/** What the program refuses to do, in words for the person. An automation takes its fault path with them. */
export class NotAllowedError extends Refusal {
  constructor(message: string) {
    super(403, message);
  }
}
