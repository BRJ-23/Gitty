import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  GitBranch,
  GitCommitHorizontal,
  Laptop,
  PackageOpen,
  Plus,
  Redo2,
  Undo2,
  Upload,
} from 'lucide-react'
import { FitAddon } from 'xterm-addon-fit'
import { Terminal } from 'xterm'
import GitGraph from './components/GitGraph'
import { routeCommitGraph } from './core/graphRouting'
import githubIcon from './assets/github-light.svg'
import 'xterm/css/xterm.css'
import './Proyecto.css'

type ProyectoProps = {
  folderPath: string
}

type DisplayCommit = GitCommitInfo & {
  isWorkingTree?: boolean
}

function getWorkingTreeCommitHash(headHash: string): string {
  return `working-tree:${headHash}`
}

function FileActions({ label }: { label: string }) {
  return (
    <span className="project-window__working-tree-actions">
      <button
        aria-label={`Undo ${label}`}
        className="project-window__working-tree-action"
        title={`Undo ${label}`}
        type="button"
      >
        <Undo2 size={14} aria-hidden="true" />
      </button>
      <button
        aria-label={`Add ${label}`}
        className="project-window__working-tree-action"
        title={`Add ${label}`}
        type="button"
      >
        <Plus size={14} aria-hidden="true" />
      </button>
    </span>
  )
}

const gitToolbarCommands = [
  { label: 'Undo', Icon: Undo2 },
  { label: 'Redo', Icon: Redo2 },
  { label: 'Commit', Icon: GitCommitHorizontal },
  { label: 'Pull', Icon: Download },
  { label: 'Push', Icon: Upload },
  { label: 'Branch', Icon: GitBranch },
  { label: 'Stash', Icon: Archive },
  { label: 'Pop', Icon: PackageOpen },
]

type DisplayCommitRef =
  | {
      kind: 'branch'
      name: string
      local: boolean
      selected: boolean
      remotes: string[]
    }
  | { kind: 'tag'; name: string }

function groupCommitRefs(refs: GitReference[]): DisplayCommitRef[] {
  const groupedRefs: DisplayCommitRef[] = []
  const branchesByName = new Map<
    string,
    Extract<DisplayCommitRef, { kind: 'branch' }>
  >()

  for (const ref of refs) {
    if (ref.kind === 'tag') {
      groupedRefs.push({ kind: 'tag', name: ref.name })
      continue
    }

    let branch = branchesByName.get(ref.name)
    if (!branch) {
      branch = {
        kind: 'branch',
        name: ref.name,
        local: false,
        selected: false,
        remotes: [],
      }
      branchesByName.set(ref.name, branch)
      groupedRefs.push(branch)
    }

    if (ref.kind === 'local') {
      branch.local = true
      branch.selected = ref.selected
    } else {
      branch.remotes.push(`${ref.remote}/${ref.name}`)
    }
  }

  return groupedRefs
}

function getBranchColorGroups(commits: GitCommitInfo[]): Map<string, number> {
  const branchNames = new Set<string>()
  for (const commit of commits) {
    for (const ref of commit.branchTags) {
      if (ref.kind !== 'tag') {
        branchNames.add(ref.name)
      }
    }
  }

  return new Map(
    Array.from(branchNames)
      .map((name, index): [string, number] => [name, (index % 9) + 1]),
  )
}

function getBranchDisplayRefs(
  commits: GitCommitInfo[],
): Map<string, Extract<DisplayCommitRef, { kind: 'branch' }>> {
  const branches = new Map<
    string,
    Extract<DisplayCommitRef, { kind: 'branch' }>
  >()

  for (const commit of commits) {
    for (const ref of commit.branchTags) {
      if (ref.kind === 'tag') {
        continue
      }

      let branch = branches.get(ref.name)
      if (!branch) {
        branch = {
          kind: 'branch',
          name: ref.name,
          local: false,
          selected: false,
          remotes: [],
        }
        branches.set(ref.name, branch)
      }

      if (ref.kind === 'local') {
        branch.local = true
        branch.selected = branch.selected || ref.selected
      } else {
        const remote = `${ref.remote}/${ref.name}`
        if (!branch.remotes.includes(remote)) {
          branch.remotes.push(remote)
        }
      }
    }
  }

  return branches
}

function formatCommitDateTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return value
  }

  const dateText = new Intl.DateTimeFormat(undefined, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date)
  const timeParts = new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).formatToParts(date)
  const timeText = timeParts
    .map((part) =>
      part.type === 'hour' && part.value.length === 1
        ? `\u00a0\u00a0${part.value}`
        : part.value,
    )
    .join('')

  return `${dateText}\u00a0\u00a0${timeText}`
}

function TerminalPanel({ folderPath }: ProyectoProps) {
  const terminalElementRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const terminalElement = terminalElementRef.current
    if (!terminalElement) {
      return
    }

    const styles = getComputedStyle(terminalElement)
    const fitAddon = new FitAddon()
    const terminal = new Terminal({
      cursorBlink: true,
      fontFamily: 'Consolas, "Courier New", monospace',
      fontSize: 13,
      theme: {
        background:
          styles.getPropertyValue('--color-very-dark').trim() || '#131418',
        foreground: styles.color,
      },
    })
    terminal.loadAddon(fitAddon)
    terminal.open(terminalElement)
    fitAddon.fit()
    terminal.focus()

    let terminalId: string | null = null
    let disposed = false
    let pendingInput = ''
    const pendingOutput: Array<{ id: string; data: string }> = []

    const reportError = (action: string, error: unknown) => {
      console.error(`No se pudo ${action} la terminal.`, error)
      if (!disposed) {
        const message =
          error instanceof Error ? error.message : 'Error desconocido.'
        terminal.writeln(`\r\n[Error al ${action} la terminal: ${message}]`)
      }
    }

    const removeOutputListener = window.projectTerminal.onData((id, data) => {
      if (id === terminalId) {
        terminal.write(data)
      } else if (terminalId === null) {
        pendingOutput.push({ id, data })
      }
    })
    const removeExitListener = window.projectTerminal.onExit((id, exitCode) => {
      if (id === terminalId) {
        terminal.writeln(`\r\n[El proceso terminó con código ${exitCode}.]`)
        terminalId = null
        terminal.options.disableStdin = true
      }
    })
    const inputListener = terminal.onData((data) => {
      if (terminalId) {
        void window.projectTerminal
          .write(terminalId, data)
          .catch((error: unknown) => reportError('escribir en', error))
      } else {
        pendingInput += data
      }
    })
    const resizeListener = terminal.onResize(({ cols, rows }) => {
      if (terminalId) {
        void window.projectTerminal
          .resize(terminalId, cols, rows)
          .catch((error: unknown) => reportError('redimensionar', error))
      }
    })
    const resizeObserver = new ResizeObserver(() => {
      fitAddon.fit()
    })
    resizeObserver.observe(terminalElement)

    void window.projectTerminal
      .start(folderPath, terminal.cols, terminal.rows)
      .then((id) => {
        if (disposed) {
          void window.projectTerminal
            .close(id)
            .catch((error: unknown) => reportError('cerrar', error))
          return
        }

        terminalId = id
        for (const output of pendingOutput) {
          if (output.id === id) {
            terminal.write(output.data)
          }
        }
        pendingOutput.length = 0

        if (pendingInput) {
          const input = pendingInput
          pendingInput = ''
          void window.projectTerminal
            .write(id, input)
            .catch((error: unknown) => reportError('escribir en', error))
        }

        void window.projectTerminal
          .resize(id, terminal.cols, terminal.rows)
          .catch((error: unknown) => reportError('redimensionar', error))
      })
      .catch((error: unknown) => {
        pendingInput = ''
        terminal.options.disableStdin = true
        reportError('iniciar', error)
      })

    return () => {
      disposed = true
      resizeObserver.disconnect()
      inputListener.dispose()
      resizeListener.dispose()
      removeOutputListener()
      removeExitListener()
      terminal.dispose()

      if (terminalId) {
        void window.projectTerminal
          .close(terminalId)
          .catch((error: unknown) => reportError('cerrar', error))
      }
    }
  }, [folderPath])

  return (
    <div
      ref={terminalElementRef}
      className="project-window__terminal"
      role="region"
      aria-label="Terminal"
    />
  )
}

function Proyecto({ folderPath }: ProyectoProps) {
  const [commits, setCommits] = useState<GitCommitInfo[]>([])
  const [workingTree, setWorkingTree] = useState<GitWorkingTreeInfo>({
    hasChanges: false,
    headHash: null,
    branchName: null,
    stagedFiles: [],
    unstagedFiles: [],
  })
  const [selectedCommitHash, setSelectedCommitHash] = useState<string | null>(
    null,
  )
  const [hoveredCommitHash, setHoveredCommitHash] = useState<string | null>(
    null,
  )
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [historyLoading, setHistoryLoading] = useState(true)
  const [modifiedFiles, setModifiedFiles] = useState<string[]>([])
  const [modifiedFilesError, setModifiedFilesError] = useState<string | null>(
    null,
  )
  const [modifiedFilesLoading, setModifiedFilesLoading] = useState(false)
  const [unstagedFilesExpanded, setUnstagedFilesExpanded] = useState(true)
  const [stagedFilesExpanded, setStagedFilesExpanded] = useState(true)
  const [commitMessage, setCommitMessage] = useState('')
  const [localBranchesExpanded, setLocalBranchesExpanded] = useState(false)
  const [remoteBranchesExpanded, setRemoteBranchesExpanded] = useState(false)
  const selectedCommit =
    commits.find((commit) => commit.hash === selectedCommitHash) ?? null
  const workingTreeCommitHash = workingTree.headHash
    ? getWorkingTreeCommitHash(workingTree.headHash)
    : null
  const isWorkingTreeSelected =
    workingTree.hasChanges &&
    selectedCommitHash !== null &&
    selectedCommitHash === workingTreeCommitHash
  const isCommitReady =
    workingTree.stagedFiles.length > 0 && commitMessage.trim().length > 0
  const displayCommits = useMemo<DisplayCommit[]>(() => {
    if (!workingTree.hasChanges || !workingTree.headHash) {
      return commits
    }

    return [
      {
        hash: getWorkingTreeCommitHash(workingTree.headHash),
        parents: [workingTree.headHash],
        branchTags: workingTree.branchName
          ? [
              {
                kind: 'local',
                name: workingTree.branchName,
                selected: true,
              },
            ]
          : [],
        decorations: '',
        comment: '',
        author: '',
        date: '',
        isWorkingTree: true,
      },
      ...commits,
    ]
  }, [commits, workingTree])
  const graphLayout = useMemo(
    () => routeCommitGraph(displayCommits),
    [displayCommits],
  )
  const { localBranches, remoteBranches } = useMemo(() => {
    const localBranchesByName = new Map<string, boolean>()
    const remoteBranchesByName = new Set<string>()

    for (const commit of commits) {
      for (const ref of commit.branchTags) {
        if (ref.kind === 'local') {
          localBranchesByName.set(ref.name, ref.selected)
        } else if (ref.kind === 'remote') {
          remoteBranchesByName.add(`${ref.remote}/${ref.name}`)
        }
      }
    }

    return {
      localBranches: Array.from(
        localBranchesByName,
        ([name, selected]) => ({ name, selected }),
      ).sort((left, right) => left.name.localeCompare(right.name)),
      remoteBranches: Array.from(remoteBranchesByName).sort((left, right) =>
        left.localeCompare(right),
      ),
    }
  }, [commits])
  const branchColorGroups = useMemo(
    () => getBranchColorGroups(commits),
    [commits],
  )
  const branchDisplayRefs = useMemo(
    () => getBranchDisplayRefs(commits),
    [commits],
  )
  const getGraphCommitAt = (
    cell: HTMLTableCellElement,
    clientY: number,
  ): DisplayCommit | null => {
    const bounds = cell.getBoundingClientRect()
    if (displayCommits.length === 0 || bounds.height === 0) {
      return null
    }

    const relativeY = Math.max(
      0,
      Math.min(1, (clientY - bounds.top) / bounds.height),
    )
    const rowIndex = Math.min(
      displayCommits.length - 1,
      Math.floor(relativeY * displayCommits.length),
    )
    return displayCommits[rowIndex] ?? null
  }

  useEffect(() => {
    let active = true
    let refreshing = false
    let lastErrorMessage: string | null = null
    setSelectedCommitHash(null)
    setHoveredCommitHash(null)
    setCommits([])
    setWorkingTree({
      hasChanges: false,
      headHash: null,
      branchName: null,
      stagedFiles: [],
      unstagedFiles: [],
    })
    setCommitMessage('')
    setHistoryLoading(true)
    setHistoryError(null)

    const refreshHistory = async () => {
      if (!active || refreshing) {
        return
      }

      refreshing = true
      try {
        const snapshot = await window.ipcRenderer.getGitHistory(folderPath)
        const history = snapshot.commits
        if (active) {
          lastErrorMessage = null
          setCommits(history)
          setWorkingTree(snapshot.workingTree)
          setHistoryError(null)
          const workingTreeCommitHash =
            snapshot.workingTree.hasChanges &&
            snapshot.workingTree.headHash
              ? getWorkingTreeCommitHash(snapshot.workingTree.headHash)
              : null
          setSelectedCommitHash((selectedHash) =>
            selectedHash &&
            (history.some((commit) => commit.hash === selectedHash) ||
              selectedHash === workingTreeCommitHash)
              ? selectedHash
              : null,
          )
        }
      } catch (error: unknown) {
        const message =
          error instanceof Error
            ? error.message
            : 'No se pudo actualizar el historial Git.'
        if (active) {
          if (message !== lastErrorMessage) {
            console.error('No se pudo actualizar el historial Git.', error)
            lastErrorMessage = message
          }
          setHistoryError(message)
        }
      } finally {
        refreshing = false
        if (active) {
          setHistoryLoading(false)
        }
      }
    }

    void refreshHistory()
    const refreshTimer = window.setInterval(() => {
      void refreshHistory()
    }, 2000)
    return () => {
      active = false
      window.clearInterval(refreshTimer)
    }
  }, [folderPath])

  useEffect(() => {
    let active = true
    if (!selectedCommitHash) {
      setModifiedFiles([])
      setModifiedFilesError(null)
      setModifiedFilesLoading(false)
      return
    }

    setModifiedFiles([])
    setModifiedFilesError(null)
    setModifiedFilesLoading(true)

    void window.ipcRenderer
      .getCommitFiles(folderPath, selectedCommitHash)
      .then((files) => {
        if (active) {
          setModifiedFiles(files)
        }
      })
      .catch((error: unknown) => {
        console.error('No se pudieron cargar los archivos del commit.', error)
        if (active) {
          setModifiedFilesError(
            error instanceof Error
              ? error.message
              : 'No se pudieron cargar los archivos del commit.',
          )
        }
      })
      .finally(() => {
        if (active) {
          setModifiedFilesLoading(false)
        }
      })

    return () => {
      active = false
    }
  }, [folderPath, selectedCommitHash])

  return (
    <div className="project-window">
      <div
        className="project-window__toolbar"
        role="toolbar"
        aria-label="Comandos Git"
      >
        {gitToolbarCommands.map(({ label, Icon }) => (
          <button
            className="project-window__toolbar-command"
            key={label}
            type="button"
          >
            <span>{label}</span>
            <Icon
              className="project-window__toolbar-command-icon"
              aria-hidden="true"
            />
          </button>
        ))}
      </div>

      <div className="project-window__workspace">
        <aside
          className="project-window__panel project-window__sidebar"
          aria-label="Menú de opciones"
        >
          <h2 className="project-window__panel-title">Opciones</h2>
          <div className="project-window__branch-sections">
            <section className="project-window__branch-section">
              <button
                className="project-window__branch-toggle"
                type="button"
                aria-expanded={localBranchesExpanded}
                aria-controls="project-local-branches"
                onClick={() => setLocalBranchesExpanded((expanded) => !expanded)}
              >
                <ChevronRight
                  className={`project-window__branch-chevron${localBranchesExpanded ? ' project-window__branch-chevron--expanded' : ''}`}
                  size={14}
                  aria-hidden="true"
                />
                <span>Local</span>
              </button>
              <ul
                className="project-window__branch-list"
                id="project-local-branches"
                hidden={!localBranchesExpanded}
              >
                {localBranches.length > 0 ? (
                  localBranches.map((branch) => (
                    <li
                      className="project-window__branch-item"
                      key={branch.name}
                    >
                      <span>{branch.name}</span>
                      {branch.selected ? (
                        <Check
                          size={13}
                          aria-label="Rama actual"
                        />
                      ) : null}
                    </li>
                  ))
                ) : (
                  <li className="project-window__branch-empty">
                    No hay ramas locales.
                  </li>
                )}
              </ul>
            </section>
            <section className="project-window__branch-section">
              <button
                className="project-window__branch-toggle"
                type="button"
                aria-expanded={remoteBranchesExpanded}
                aria-controls="project-remote-branches"
                onClick={() =>
                  setRemoteBranchesExpanded((expanded) => !expanded)
                }
              >
                <ChevronRight
                  className={`project-window__branch-chevron${remoteBranchesExpanded ? ' project-window__branch-chevron--expanded' : ''}`}
                  size={14}
                  aria-hidden="true"
                />
                <span>Remoto</span>
              </button>
              <ul
                className="project-window__branch-list"
                id="project-remote-branches"
                hidden={!remoteBranchesExpanded}
              >
                {remoteBranches.length > 0 ? (
                  remoteBranches.map((branch) => (
                    <li className="project-window__branch-item" key={branch}>
                      {branch}
                    </li>
                  ))
                ) : (
                  <li className="project-window__branch-empty">
                    No hay ramas remotas.
                  </li>
                )}
              </ul>
            </section>
          </div>
        </aside>

        <div
          className="project-window__center"
        >
          <div
            className="project-window__center-main"
            role="region"
            aria-label="Historial del proyecto"
          >
            <table className="project-window__commit-table">
              <thead>
                <tr>
                  <th className="project-window__commit-refs" scope="col">
                    Branch/tag
                  </th>
                  <th className="project-window__commit-sha" scope="col">
                    SHA
                  </th>
                  <th
                    className="project-window__commit-graph-heading"
                    scope="col"
                    style={{ width: graphLayout.width }}
                  >
                    Gráfico
                  </th>
                  <th className="project-window__commit-comment" scope="col">
                    Comentario
                  </th>
                  <th scope="col">Autor</th>
                  <th scope="col">Fecha/hora</th>
                </tr>
              </thead>
              <tbody>
                {historyLoading ? (
                  <tr>
                    <td className="project-window__history-message" colSpan={6}>
                      Cargando historial…
                    </td>
                  </tr>
                ) : historyError && commits.length === 0 ? (
                  <tr>
                    <td
                      className="project-window__history-message project-window__history-message--error"
                      colSpan={6}
                    >
                      {historyError}
                    </td>
                  </tr>
                ) : commits.length === 0 ? (
                  <tr>
                    <td className="project-window__history-message" colSpan={6}>
                      No hay commits para mostrar.
                    </td>
                  </tr>
                ) : (
                  <>
                    {historyError ? (
                      <tr>
                        <td
                          className="project-window__history-message project-window__history-message--error"
                          colSpan={6}
                        >
                          {historyError}
                        </td>
                      </tr>
                    ) : null}
                    {displayCommits.map((commit, index) => {
                    const routedCommit = graphLayout.nodes[index]
                    if (!routedCommit) {
                      throw new Error(
                        `No existe el enrutamiento del commit "${commit.hash}".`,
                      )
                    }
                    const isWorkingTreeCommit = commit.isWorkingTree === true
                    const isCommitSelected =
                      selectedCommitHash === commit.hash
                    const isCommitHovered = hoveredCommitHash === commit.hash
                    const isCommitHighlighted =
                      isCommitSelected || isCommitHovered
                    const fallbackBranch = branchDisplayRefs.get(
                      routedCommit.assignedBranch,
                    )
                    const fallbackBranchColorGroup = branchColorGroups.get(
                      routedCommit.assignedBranch,
                    )
                    const fallbackBranchTitle = fallbackBranch
                      ? [
                          ...fallbackBranch.remotes,
                          ...(fallbackBranch.local
                            ? [`${fallbackBranch.name}(local)`]
                            : []),
                        ].join('\n')
                      : routedCommit.assignedBranch

                    return (
                    <tr
                      aria-selected={isCommitSelected}
                      className={[
                        'project-window__commit-row',
                        isCommitSelected
                          ? 'project-window__commit-row--selected'
                          : '',
                        isCommitHovered
                          ? 'project-window__commit-row--hovered'
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      key={commit.hash}
                      onPointerEnter={() => setHoveredCommitHash(commit.hash)}
                      onPointerLeave={() => setHoveredCommitHash(null)}
                      onPointerMove={(event) => {
                        const target = event.target
                        if (
                          !(target instanceof Element) ||
                          !target.closest('.project-window__commit-graph')
                        ) {
                          setHoveredCommitHash(commit.hash)
                        }
                      }}
                      onClick={() => setSelectedCommitHash(commit.hash)}
                    >
                      <td className="project-window__commit-refs">
                        {!isWorkingTreeCommit &&
                        commit.branchTags.length > 0 ? (
                          <div className="project-window__ref-list">
                            {groupCommitRefs(commit.branchTags).map((ref) => {
                              const key = `${ref.kind}:${ref.name}`
                              const colorGroup =
                                ref.kind === 'branch'
                                  ? branchColorGroups.get(ref.name)
                                  : undefined
                              if (
                                ref.kind === 'branch' &&
                                colorGroup === undefined
                              ) {
                                throw new Error(
                                  `No hay una paleta asignada a la rama "${ref.name}".`,
                                )
                              }
                              const title =
                                ref.kind === 'tag'
                                  ? ref.name
                                  : [
                                      ...ref.remotes,
                                      ...(ref.local
                                        ? [`${ref.name}(local)`]
                                        : []),
                                    ].join('\n')

                              return (
                                <span
                                  className={[
                                    'project-window__ref',
                                    colorGroup !== undefined
                                      ? `project-window__ref--graph-${colorGroup}`
                                      : '',
                                    ref.kind === 'branch' && ref.selected
                                      ? 'project-window__ref--selected'
                                      : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' ')}
                                  key={key}
                                  style={
                                    ref.kind === 'tag'
                                      ? {
                                          backgroundColor:
                                            routedCommit.color.replace(
                                              '-light)',
                                              '-dark)',
                                            ),
                                        }
                                      : colorGroup !== undefined
                                        ? {
                                            backgroundColor: `var(--color-graph-${colorGroup})`,
                                          }
                                        : undefined
                                  }
                                  title={title}
                                >
                                  {ref.kind === 'branch' && ref.selected ? (
                                    <Check
                                      className="project-window__ref-selected"
                                      size={12}
                                      aria-hidden="true"
                                    />
                                  ) : null}
                                  <span className="project-window__ref-name">
                                    {ref.name}
                                  </span>
                                  {ref.kind === 'branch' ? (
                                    <span className="project-window__ref-icons">
                                      {ref.local ? (
                                        <Laptop size={12} aria-hidden="true" />
                                      ) : null}
                                      {ref.remotes.length > 0 ? (
                                        <img
                                          className="project-window__ref-icon"
                                          src={githubIcon}
                                          alt=""
                                          aria-hidden="true"
                                        />
                                      ) : null}
                                    </span>
                                  ) : null}
                                </span>
                              )
                            })}
                          </div>
                        ) : !isWorkingTreeCommit && isCommitHighlighted ? (
                          <div className="project-window__ref-list">
                            <span
                              className={[
                                'project-window__ref',
                                fallbackBranchColorGroup !== undefined
                                  ? `project-window__ref--graph-${fallbackBranchColorGroup}`
                                  : '',
                                fallbackBranch?.selected
                                  ? 'project-window__ref--selected'
                                  : '',
                              ]
                                .filter(Boolean)
                                .join(' ')}
                              style={{
                                backgroundColor:
                                  fallbackBranchColorGroup !== undefined
                                    ? `var(--color-graph-${fallbackBranchColorGroup}-dark)`
                                    : routedCommit.color.replace(
                                        '-light)',
                                        '-dark)',
                                      ),
                              }}
                              title={fallbackBranchTitle}
                            >
                              {fallbackBranch?.selected ? (
                                <Check
                                  className="project-window__ref-selected"
                                  size={12}
                                  aria-hidden="true"
                                />
                              ) : null}
                              <span className="project-window__ref-name">
                                {routedCommit.assignedBranch}
                              </span>
                              {fallbackBranch ? (
                                <span className="project-window__ref-icons">
                                  {fallbackBranch.local ? (
                                    <Laptop size={12} aria-hidden="true" />
                                  ) : null}
                                  {fallbackBranch.remotes.length > 0 ? (
                                    <img
                                      className="project-window__ref-icon"
                                      src={githubIcon}
                                      alt=""
                                      aria-hidden="true"
                                    />
                                  ) : null}
                                </span>
                              ) : null}
                            </span>
                          </div>
                        ) : null}
                      </td>
                      <td className="project-window__commit-sha">
                        {isWorkingTreeCommit ? null : (
                          <code title={commit.hash}>
                            {commit.hash.slice(0, 7)}
                          </code>
                        )}
                      </td>
                      {index === 0 ? (
                        <td
                          className="project-window__commit-graph"
                          rowSpan={displayCommits.length}
                          style={{
                            width: graphLayout.width,
                            minWidth: graphLayout.width,
                          }}
                          onPointerEnter={(event) => {
                            const graphCommit = getGraphCommitAt(
                              event.currentTarget,
                              event.clientY,
                            )
                            if (graphCommit) {
                              setHoveredCommitHash(graphCommit.hash)
                            }
                          }}
                          onPointerMove={(event) => {
                            const graphCommit = getGraphCommitAt(
                              event.currentTarget,
                              event.clientY,
                            )
                            if (graphCommit) {
                              setHoveredCommitHash(graphCommit.hash)
                            }
                          }}
                          onClick={(event) => {
                            event.stopPropagation()
                            const graphCommit = getGraphCommitAt(
                              event.currentTarget,
                              event.clientY,
                            )
                            if (graphCommit) {
                              setSelectedCommitHash(graphCommit.hash)
                            }
                          }}
                        >
                          <GitGraph
                            layout={graphLayout}
                            selectedCommitHash={selectedCommitHash}
                          />
                        </td>
                      ) : null}
                      <td className="project-window__commit-comment">
                        {commit.comment}
                      </td>
                      <td>{commit.author}</td>
                      <td>{formatCommitDateTime(commit.date)}</td>
                    </tr>
                    )
                    })}
                  </>
                )}
              </tbody>
            </table>
          </div>
          <div
            className="project-window__center-bottom"
          >
            <TerminalPanel folderPath={folderPath} />
          </div>
        </div>

        <aside
          className="project-window__panel project-window__details"
          aria-label="Información del elemento seleccionado"
        >
          <h2 className="project-window__panel-title">Detalles</h2>
          {isWorkingTreeSelected ? (
            <div className="project-window__details-content project-window__details-content--working-tree">
              <section className="project-window__working-tree-section">
                <div className="project-window__working-tree-heading">
                  <button
                    aria-expanded={unstagedFilesExpanded}
                    aria-controls="working-tree-unstaged-files"
                    className="project-window__working-tree-toggle"
                    onClick={() =>
                      setUnstagedFilesExpanded((expanded) => !expanded)
                    }
                    type="button"
                  >
                    <ChevronDown
                      className={
                        unstagedFilesExpanded
                          ? 'project-window__working-tree-chevron'
                          : 'project-window__working-tree-chevron project-window__working-tree-chevron--collapsed'
                      }
                      size={14}
                      aria-hidden="true"
                    />
                    <span>Changed Files</span>
                  </button>
                  <FileActions label="Changed Files" />
                </div>
                {unstagedFilesExpanded ? (
                  <ul
                    className="project-window__working-tree-files"
                    id="working-tree-unstaged-files"
                  >
                    {workingTree.unstagedFiles.length > 0 ? (
                      workingTree.unstagedFiles.map((file) => (
                        <li
                          className="project-window__working-tree-file"
                          key={file}
                        >
                          <code>{file}</code>
                          <FileActions label={file} />
                        </li>
                      ))
                    ) : (
                      <li className="project-window__working-tree-empty">
                        No unstaged files
                      </li>
                    )}
                  </ul>
                ) : null}
              </section>

              <section className="project-window__working-tree-section">
                <div className="project-window__working-tree-heading">
                  <button
                    aria-expanded={stagedFilesExpanded}
                    aria-controls="working-tree-staged-files"
                    className="project-window__working-tree-toggle"
                    onClick={() =>
                      setStagedFilesExpanded((expanded) => !expanded)
                    }
                    type="button"
                  >
                    <ChevronDown
                      className={
                        stagedFilesExpanded
                          ? 'project-window__working-tree-chevron'
                          : 'project-window__working-tree-chevron project-window__working-tree-chevron--collapsed'
                      }
                      size={14}
                      aria-hidden="true"
                    />
                    <span>Staged Files</span>
                  </button>
                  <FileActions label="Staged Files" />
                </div>
                {stagedFilesExpanded ? (
                  <ul
                    className="project-window__working-tree-files"
                    id="working-tree-staged-files"
                  >
                    {workingTree.stagedFiles.length > 0 ? (
                      workingTree.stagedFiles.map((file) => (
                        <li
                          className="project-window__working-tree-file"
                          key={file}
                        >
                          <code>{file}</code>
                          <FileActions label={file} />
                        </li>
                      ))
                    ) : (
                      <li className="project-window__working-tree-empty">
                        No staged files
                      </li>
                    )}
                  </ul>
                ) : null}
              </section>

              <section className="project-window__working-tree-commit">
                <h3 className="project-window__working-tree-commit-title">
                  <span>Commit</span>
                  <Archive size={16} aria-hidden="true" />
                </h3>
                <textarea
                  aria-label="Commit message"
                  className="project-window__commit-message"
                  onChange={(event) => setCommitMessage(event.target.value)}
                  placeholder="Commit message"
                  value={commitMessage}
                />
                <button
                  aria-disabled={!isCommitReady}
                  className={`project-window__commit-button ${
                    isCommitReady
                      ? 'project-window__commit-button--ready'
                      : 'project-window__commit-button--not-ready'
                  }`}
                  type="button"
                >
                  Commit
                </button>
              </section>
            </div>
          ) : selectedCommit ? (
            <div className="project-window__details-content">
              <dl className="project-window__details-list">
                <div className="project-window__details-item">
                  <dt className="project-window__details-label">Commit</dt>
                  <dd className="project-window__details-value">
                    <code>{selectedCommit.hash}</code>
                  </dd>
                </div>
                <div className="project-window__details-item">
                  <dt className="project-window__details-label">Comentario</dt>
                  <dd className="project-window__details-value">
                    {selectedCommit.comment}
                  </dd>
                </div>
                <div className="project-window__details-item">
                  <dt className="project-window__details-label">Author</dt>
                  <dd className="project-window__details-value">
                    {selectedCommit.author}
                    <small className="project-window__details-date">
                      {formatCommitDateTime(selectedCommit.date)}
                    </small>
                  </dd>
                </div>
                <div className="project-window__details-item">
                  <dt className="project-window__details-label">Modificado</dt>
                  <dd className="project-window__details-value">
                    {modifiedFilesLoading ? (
                      <p className="project-window__details-message">
                        Cargando archivos…
                      </p>
                    ) : modifiedFilesError ? (
                      <p className="project-window__details-message project-window__details-message--error">
                        {modifiedFilesError}
                      </p>
                    ) : modifiedFiles.length > 0 ? (
                      <ul className="project-window__file-list">
                        {modifiedFiles.map((file) => (
                          <li key={file}>
                            <code>{file}</code>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="project-window__details-message">
                        No hay archivos modificados.
                      </p>
                    )}
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <p className="project-window__empty-message">
              Selecciona un elemento para ver su información.
            </p>
          )}
        </aside>
      </div>
    </div>
  )
}

export default Proyecto
