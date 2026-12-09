/// <reference types="vite-plugin-electron/electron-env" />

declare namespace NodeJS {
  interface ProcessEnv {
    /**
     * The built directory structure
     *
     * ```tree
     * ├─┬─┬ dist
     * │ │ └── index.html
     * │ │
     * │ ├─┬ dist-electron
     * │ │ ├── main.js
     * │ │ └── preload.js
     * │
     * ```
     */
    APP_ROOT: string
    /** /dist/ or /public/ */
    VITE_PUBLIC: string
  }
}

// Used in Renderer process, expose in `preload.ts`
interface GitCommitInfo {
  hash: string
  parents: string[]
  branchTags: GitReference[]
  decorations?: string
  comment: string
  author: string
  date: string
}

interface GitWorkingTreeInfo {
  hasChanges: boolean
  headHash: string | null
  branchName: string | null
  stagedFiles: string[]
  unstagedFiles: string[]
}

interface GitHistorySnapshot {
  commits: GitCommitInfo[]
  workingTree: GitWorkingTreeInfo
}

type GitReference =
  | { name: string; kind: 'local'; selected: boolean }
  | { name: string; kind: 'tag' }
  | { name: string; kind: 'remote'; remote: string }

interface Window {
  ipcRenderer: import('electron').IpcRenderer & {
    selectFolder: () => Promise<string | null>
    getGitHistory: (repositoryPath: string) => Promise<GitHistorySnapshot>
    getCommitFiles: (
      repositoryPath: string,
      commitHash: string,
    ) => Promise<string[]>
  }
  projectTerminal: {
    start: (cwd: string, cols: number, rows: number) => Promise<string>
    write: (terminalId: string, data: string) => Promise<void>
    resize: (terminalId: string, cols: number, rows: number) => Promise<void>
    close: (terminalId: string) => Promise<void>
    onData: (listener: (terminalId: string, data: string) => void) => () => void
    onExit: (
      listener: (terminalId: string, exitCode: number) => void,
    ) => () => void
  }
}
