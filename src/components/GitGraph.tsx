import type { CommitGraphLayout } from '../core/graphRouting'

type GitGraphProps = {
  layout: CommitGraphLayout
  selectedCommitHash: string | null
}

function getCommitCircleRadius(
  node: CommitGraphLayout['nodes'][number],
): number {
  if (!node.isMerge) {
    return 9
  }

  return node.refs.some(
    (ref) => ref.kind === 'local' && ref.selected,
  )
    ? 7
    : 5
}

function getDarkGraphColor(color: string): string {
  return color.replace('-light)', '-dark)')
}

function getBaseGraphColor(color: string): string {
  return color.replace('-light)', ')')
}

export default function GitGraph({
  layout,
  selectedCommitHash,
}: GitGraphProps) {
  const rightLineX = layout.width - 2

  return (
    <svg
      className="project-window__commit-graph-svg"
      width={layout.width}
      height={layout.height}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      role="img"
      aria-label="Gráfico de commits"
    >
      {layout.nodes.map((node) => {
        const radius = getCommitCircleRadius(node)

        return (
          <rect
            key={`commit-band:${node.hash}`}
            x={node.x}
            y={node.y - radius}
            width={rightLineX - node.x}
            height={radius * 2}
            fill={
              !node.isWorkingTree && node.hash === selectedCommitHash
                ? getBaseGraphColor(node.color)
                : getDarkGraphColor(node.color)
            }
          />
        )
      })}
      {layout.edges.map((edge, index) => (
        <path
          key={`edge:${index}`}
          d={edge.path}
          fill="none"
          stroke={edge.color}
          strokeWidth={2}
          strokeLinecap="round"
        />
      ))}
      {layout.nodes.map((node) => {
        const radius = getCommitCircleRadius(node)
        if (node.isWorkingTree) {
          return null
        }

        return (
          <line
            key={`commit-marker:${node.hash}`}
            x1={rightLineX}
            x2={rightLineX}
            y1={node.y - radius}
            y2={node.y + radius}
            stroke={node.color}
            strokeWidth={2}
          />
        )
      })}
      {layout.nodes.map((node) => {
        return (
          <circle
            key={node.hash}
            cx={node.x}
            cy={node.y}
            r={getCommitCircleRadius(node)}
            fill={node.isMerge ? node.color : 'var(--color-dark)'}
            stroke={node.color}
            strokeWidth={2}
            strokeDasharray={node.isWorkingTree ? '3 2' : undefined}
          />
        )
      })}
    </svg>
  )
}
