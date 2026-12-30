// Runs inside the page of the main window, apart from the page's own code. It gives the page exactly two requests to the
// window program: let the person pick a folder, of which the page gets the name and nothing else, and open the question
// "Join a team", which the person then answers in a window of the program itself.
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('salesSuite', {
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('sales-suite:pick-folder') as Promise<string | null>,
  joinTeam: (): Promise<boolean> => ipcRenderer.invoke('sales-suite:join-team') as Promise<boolean>,
})
