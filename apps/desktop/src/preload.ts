// What the page of a window with a terminal may ask of the main process, and nothing more: send
// keystrokes, say its new size, and hear the terminal's output and its end (terminal.ts). The page
// runs isolated from Node, so this narrow bridge is its only way to the terminal.
//
// The no-project screen (view/home.ts) gets a second bridge, burfdeckHome: the decks opened
// lately, a folder chosen, a deck opened, the sample copied (home.ts in the main process).
//
// The Export dialog (view/export-dialog.ts) gets a third, burfdeckFiles: the system's dialogs to
// choose where a PDF or pictures go, and showing a file in the file manager (main.ts, answerFiles).
//
// The demos' Setup dialog (view/demo-setup-dialog.ts), in the editor's window or the presenter
// view, gets a fourth, burfdeckSystem: the clipboard, and a web page opened in the presenter's own
// browser (main.ts, answerSystem), for the logins a demo's setup commands run. The presenter view
// also uses it to step aside for the demo browser, and to come back over it (view/present.ts).
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("burfdeckTerminal", {
  write: (data: string): void => ipcRenderer.send("terminal:input", data),
  resize: (cols: number, rows: number): void => ipcRenderer.send("terminal:resize", cols, rows),
  onData: (listener: (data: string) => void): void => {
    ipcRenderer.on("terminal:data", (_event, data: string) => listener(data));
  },
  onExit: (listener: (code: number) => void): void => {
    ipcRenderer.on("terminal:exit", (_event, code: number) => listener(code));
  },
});

contextBridge.exposeInMainWorld("burfdeckHome", {
  recent: (): Promise<unknown> => ipcRenderer.invoke("home:recent"),
  choose: (): Promise<unknown> => ipcRenderer.invoke("home:choose"),
  open: (deck: string): Promise<unknown> => ipcRenderer.invoke("home:open", deck),
  sample: (): Promise<unknown> => ipcRenderer.invoke("home:sample"),
  // From the editor window: close this deck, once nvim agrees, and show the no-project screen.
  leave: (): void => ipcRenderer.send("home:leave"),
});

contextBridge.exposeInMainWorld("burfdeckSystem", {
  copy: (text: string): void => ipcRenderer.send("system:copy", text),
  paste: (): Promise<string> => ipcRenderer.invoke("system:paste") as Promise<string>,
  open: (link: string): void => ipcRenderer.send("system:open", link),
  stepAside: (aside: boolean): void => ipcRenderer.send("system:step-aside", aside),
});

contextBridge.exposeInMainWorld("burfdeckFiles", {
  pdf: (suggested: string): Promise<string | undefined> => ipcRenderer.invoke("files:pdf", suggested) as Promise<string | undefined>,
  folder: (suggested: string): Promise<string | undefined> => ipcRenderer.invoke("files:folder", suggested) as Promise<string | undefined>,
  show: (path: string): void => ipcRenderer.send("files:show", path),
});
