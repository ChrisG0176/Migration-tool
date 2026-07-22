'use client';

import { BaseEdge, EdgeLabelRenderer, getStraightPath, type EdgeProps } from '@xyflow/react';

interface MigrationPathData {
  label?: string;
  status?: 'pending' | 'in-progress' | 'completed' | 'failed';
}

const STATUS_COLORS: Record<string, string> = {
  'pending': '#9ca3af',
  'in-progress': '#3b82f6',
  'completed': '#22c55e',
  'failed': '#ef4444',
};

export function MigrationPathEdge({
  id, sourceX, sourceY, targetX, targetY, data,
}: EdgeProps) {
  const d = data as unknown as MigrationPathData;
  const [edgePath, labelX, labelY] = getStraightPath({ sourceX, sourceY, targetX, targetY });
  const color = STATUS_COLORS[d?.status ?? 'pending'] ?? STATUS_COLORS.pending;

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{ stroke: color, strokeWidth: 2, strokeDasharray: d?.status === 'in-progress' ? '6 3' : undefined }}
      />
      {d?.label && (
        <EdgeLabelRenderer>
          <div
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)` }}
            className="pointer-events-none absolute rounded-full bg-white px-2 py-0.5 text-xs font-medium shadow-sm ring-1 ring-gray-200 dark:bg-gray-800 dark:ring-gray-700"
          >
            {d.label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
