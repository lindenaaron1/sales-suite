import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './lib/back-guard'; // before the router, so that it hears of Back first
import { installWriteGuard } from './lib/write-guard';
import { Gate } from './team/Gate';
import { installTeam } from './team/store';
import { App } from './App';

// Under the guard against double saves: a save that waits for the sign-in is still one save.
installTeam();
installWriteGuard();
createRoot(document.getElementById('root')!).render(<BrowserRouter><Gate><App /></Gate></BrowserRouter>);
