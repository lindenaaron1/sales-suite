import { createContext, useContext } from 'react';

/** What the page on the screen says about itself: its name for the tab, and what the gear menu can edit. */
export interface PageTitle {
  readonly title: string | null;
  readonly object?: string | null;
  /** The API name of the page's design. */
  readonly page?: string | null;
}
const Context = createContext<(title: PageTitle) => void>(() => undefined);
export const TitleProvider = Context.Provider;
export const usePageTitle = (): ((title: PageTitle) => void) => useContext(Context);
