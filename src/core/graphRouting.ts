const LANE_WIDTH = 24
const ROW_HEIGHT = 36
const GRAPH_PADDING = 12
const GRAPH_COLOR_COUNT = 9

function getGraphColor(index: number): string {
  const colorIndex = (index % GRAPH_COLOR_COUNT) + 1
  return `var(--color-graph-${colorIndex}-light)`
}

type CommitSource = Pick<
  GitCommitInfo,
  'hash' | 'parents' | 'branchTags' | 'decorations' | 'comment'
> & { isWorkingTree?: boolean }
type GraphPoint = { x: number; y: number }
type GraphEdge = {
  from: GraphPoint
  to: GraphPoint
  color: string
  kind: 'first-parent' | 'merge'
  path: string
}

export type RoutedCommit = {
  hash: string
  x: number
  y: number
  color: string
  assignedBranch: string
  refs: GitReference[]
  isMerge: boolean
  isWorkingTree: boolean
  edges: GraphEdge[]
}

export type CommitGraphLayout = {
  nodes: RoutedCommit[]
  edges: GraphEdge[]
  width: number
  height: number
}

type ActiveLane = {
  hash: string
  color: string
  assignedBranch: string
}

function getBranchRefName(refs: GitReference[]): string | undefined {
  const branches = refs.filter(
    (ref): ref is Exclude<GitReference, { kind: 'tag' }> =>
      ref.kind !== 'tag',
  )
  const ref =
    branches.find((branch) => branch.kind === 'local' && branch.selected) ??
    branches.find((branch) => branch.kind === 'local') ??
    branches[0]

  return ref?.name
}

function getDecorations(commit: CommitSource): string[] {
  return (commit.decorations ?? '')
    .split(',')
    .map((decoration) => decoration.trim())
    .filter(Boolean)
}

function getOriginHeadTarget(commit: CommitSource): string | undefined {
  const originHead = getDecorations(commit).find((decoration) =>
    /^origin\/HEAD(?:\s*->\s*.+)?$/i.test(decoration),
  )
  const target = originHead?.match(/^origin\/HEAD\s*->\s*(.+)$/i)?.[1]
  if (target) {
    return target.trim().replace(/^origin\//i, '')
  }

  return commit.branchTags.find(
    (ref) => ref.kind === 'remote' && ref.remote === 'origin',
  )?.name
}

function getBranchRefColor(
  refs: GitReference[],
  colorsByBranch: Map<string, string>,
): string | undefined {
  const branchName = getBranchRefName(refs)
  return branchName ? colorsByBranch.get(branchName) : undefined
}

function getPrimaryBranch(
  commits: CommitSource[],
): { tip: CommitSource; name: string } | undefined {
  const originHeadTip = commits.find((commit) =>
    getDecorations(commit).some((decoration) =>
      /^origin\/HEAD(?:\s*->\s*.+)?$/i.test(decoration),
    ),
  )
  if (originHeadTip) {
    const name =
      getOriginHeadTarget(originHeadTip) ??
      getBranchRefName(originHeadTip.branchTags) ??
      'main'
    const tip =
      commits.find((commit) =>
        commit.branchTags.some(
          (ref) => ref.kind !== 'tag' && ref.name === name,
        ),
      ) ?? originHeadTip
    return {
      tip,
      name,
    }
  }

  for (const name of ['main', 'master']) {
    const tip = commits.find((commit) =>
      commit.branchTags.some(
        (ref) => ref.kind !== 'tag' && ref.name.toLowerCase() === name,
      ),
    )
    if (tip) {
      return { tip, name }
    }
  }

  const headDecorationTip = commits.find((commit) =>
    getDecorations(commit).some((decoration) =>
      /^HEAD(?:\s*->\s*.+)?$/i.test(decoration),
    ),
  )
  if (headDecorationTip) {
    const headTarget = getDecorations(headDecorationTip)
      .find((decoration) => /^HEAD\s*->\s*.+$/i.test(decoration))
      ?.replace(/^HEAD\s*->\s*/i, '')
      .replace(/^origin\//i, '')
    const name =
      headTarget ?? getBranchRefName(headDecorationTip.branchTags)
    const tip = name
      ? commits.find((commit) =>
          commit.branchTags.some(
            (ref) => ref.kind !== 'tag' && ref.name === name,
          ),
        ) ?? headDecorationTip
      : headDecorationTip
    return {
      tip,
      name: name ?? 'HEAD',
    }
  }

  const selectedTip = commits.find((commit) =>
    commit.branchTags.some(
      (ref) => ref.kind === 'local' && ref.selected,
    ),
  )
  if (selectedTip) {
    return {
      tip: selectedTip,
      name: getBranchRefName(selectedTip.branchTags) ?? 'HEAD',
    }
  }

  const tip = commits[0]
  return tip
    ? { tip, name: getBranchRefName(tip.branchTags) ?? 'HEAD' }
    : undefined
}

function firstFreeLane(lanes: Map<number, ActiveLane>): number {
  let lane = 1
  while (lanes.has(lane)) {
    lane += 1
  }
  return lane
}

function getMergeBranchName(comment: string): string | undefined {
  const mergeBranch = comment.match(
    /\bMerge (?:remote-tracking )?branch ['"]([^'"]+)['"]/i,
  )?.[1]
  return mergeBranch?.replace(/^origin\//i, '')
}

function createEdge(
  from: GraphPoint,
  to: GraphPoint,
  color: string,
  kind: GraphEdge['kind'],
): GraphEdge {
  const horizontalDistance = to.x - from.x
  const verticalDistance = to.y - from.y
  const directionX = Math.sign(horizontalDistance)
  const directionY = Math.sign(verticalDistance)
  const radius = Math.min(
    9,
    Math.abs(horizontalDistance) / 2,
    Math.abs(verticalDistance) / 2,
  )
  const path = horizontalDistance === 0 || verticalDistance === 0
    ? `M ${from.x} ${from.y} L ${to.x} ${to.y}`
    : kind === 'merge'
      ? `M ${from.x} ${from.y} H ${to.x - directionX * radius} Q ${to.x} ${from.y} ${to.x} ${from.y + directionY * radius} V ${to.y}`
      : `M ${from.x} ${from.y} V ${to.y - directionY * radius} Q ${from.x} ${to.y} ${from.x + directionX * radius} ${to.y} H ${to.x}`

  return { from, to, color, kind, path }
}

export function routeCommitGraph(
  commits: CommitSource[],
): CommitGraphLayout {
  const branchNames = Array.from(
    new Set(
      commits.flatMap((commit) =>
        commit.branchTags.flatMap((ref) =>
          ref.kind === 'tag' ? [] : [ref.name],
        ),
      ),
    ),
  )
  const colorsByBranch = new Map<string, string>(
    branchNames.map(
      (name, index): [string, string] => [name, getGraphColor(index)],
    ),
  )
  const commitsByHash = new Map(commits.map((commit) => [commit.hash, commit]))
  const primaryBranch = getPrimaryBranch(commits)
  const mainLineHashes = new Set<string>()
  if (primaryBranch) {
    let hash: string | undefined = primaryBranch.tip.hash
    while (hash && !mainLineHashes.has(hash)) {
      mainLineHashes.add(hash)
      hash = commitsByHash.get(hash)?.parents[0]
    }
  }

  const lanes = new Map<number, ActiveLane>()
  const primaryColor = primaryBranch
    ? colorsByBranch.get(primaryBranch.name) ??
      getBranchRefColor(primaryBranch.tip.branchTags, colorsByBranch) ??
    getGraphColor(0)
    : getGraphColor(0)
  if (primaryBranch) {
    lanes.set(0, {
      hash: primaryBranch.tip.hash,
      color: primaryColor,
      assignedBranch: primaryBranch.name,
    })
  }

  const nodes: RoutedCommit[] = []
  for (const [index, commit] of commits.entries()) {
    const waitingLanes = Array.from(lanes.entries())
      .filter(([, lane]) => lane.hash === commit.hash)
      .sort(([left], [right]) => left - right)
    const isMainLineCommit = mainLineHashes.has(commit.hash)
    const lane = isMainLineCommit
      ? 0
      : waitingLanes.length > 0
        ? waitingLanes[0][0]
        : firstFreeLane(lanes)
    const matchedLane = waitingLanes.find(([waitingLane]) => waitingLane === lane)
    const assignedBranch = isMainLineCommit
      ? primaryBranch?.name ?? 'HEAD'
      : matchedLane?.[1].assignedBranch ??
        getBranchRefName(commit.branchTags) ??
        primaryBranch?.name ??
        'HEAD'
    const color = isMainLineCommit
      ? primaryColor
      : matchedLane?.[1].color ??
        getBranchRefColor(commit.branchTags, colorsByBranch) ??
      getGraphColor(lane - 1)

    for (const [waitingLane] of waitingLanes) {
      if (waitingLane !== lane) {
        lanes.delete(waitingLane)
      }
    }

    const x = GRAPH_PADDING + lane * LANE_WIDTH
    const y = index * ROW_HEIGHT + ROW_HEIGHT / 2
    const node: RoutedCommit = {
      hash: commit.hash,
      x,
      y,
      color,
      assignedBranch,
      refs: commit.branchTags,
      isMerge: commit.parents.length > 1,
      isWorkingTree: commit.isWorkingTree ?? false,
      edges: [],
    }
    nodes.push(node)

    const [firstParent, mergeParent] = commit.parents
    if (firstParent) {
      lanes.set(lane, { hash: firstParent, color, assignedBranch })
    } else {
      lanes.delete(lane)
    }

    if (mergeParent && !mainLineHashes.has(mergeParent)) {
      const mergeLane = Array.from(lanes.entries())
        .filter(([, activeLane]) => activeLane.hash === mergeParent)
        .sort(([left], [right]) => left - right)[0]?.[0]
      if (mergeLane === undefined) {
        const newLane = firstFreeLane(lanes)
        const parentRefs = commitsByHash.get(mergeParent)?.branchTags ?? []
        const mergeBranch =
          getBranchRefName(parentRefs) ??
          getMergeBranchName(commit.comment) ??
          primaryBranch?.name ??
          'HEAD'
        lanes.set(newLane, {
          hash: mergeParent,
          color:
            getBranchRefColor(parentRefs, colorsByBranch) ??
            getGraphColor(newLane - 1),
          assignedBranch: mergeBranch,
        })
      }
    }
  }

  const nodesByHash = new Map(nodes.map((node) => [node.hash, node]))
  const edges: GraphEdge[] = []
  for (const [index, commit] of commits.entries()) {
    const node = nodes[index]
    if (!node) {
      continue
    }

    for (const [parentIndex, parentHash] of commit.parents.entries()) {
      const parent = nodesByHash.get(parentHash)
      if (!parent) {
        continue
      }

      const kind = parentIndex === 0 ? 'first-parent' : 'merge'
      const edge = createEdge(
        { x: node.x, y: node.y },
        { x: parent.x, y: parent.y },
        kind === 'merge' ? parent.color : node.color,
        kind,
      )
      node.edges.push(edge)
      edges.push(edge)
    }
  }

  const maxLane = Math.max(
    0,
    ...nodes.map((node) => (node.x - GRAPH_PADDING) / LANE_WIDTH),
  )
  return {
    nodes,
    edges,
    width: Math.max(400, GRAPH_PADDING * 2 + (maxLane + 1) * LANE_WIDTH),
    height: commits.length * ROW_HEIGHT,
  }
}
