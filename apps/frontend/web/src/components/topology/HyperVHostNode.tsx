'use client';

import { Handle, Position, type NodeProps } from '@xyflow/react';

interface HyperVHostData {
  label: string;
  hostAddress: string;
  totalVMs: number;
  runningVMs: number;
  memoryUsedPct: number;
}

export function HyperVHostNode({ data, selected }: NodeProps) {
  const d = data as unknown as HyperVHostData;
  return (
    <div
      className={`rounded-xl border-2 bg-white px-4 py-3 shadow-sm dark:bg-gray-900 min-w-[180px] ${
        selected ? 'border-brand-500' : 'border-indigo-400'
      }`}
    >
      <Handle type="target" position={Position.Top} />
      <div className="flex items-center gap-2">
        <span className="text-lg">🖥️</span>
        <div className="min-w-0">
          <p className="text-xs font-bold text-indigo-700 dark:text-indigo-400 truncate">{d.label}</p>
          <p className="text-xs text-gray-400">{d.hostAddress}</p>
        </div>
      </div>
      <div className="mt-2 flex gap-3 text-xs text-gray-500">
        <span>{d.runningVMs}/{d.totalVMs} VMs</span>
        <span className={d.memoryUsedPct > 85 ? 'text-red-500' : 'text-green-600'}>
          {d.memoryUsedPct}% mem
        </span>
      </div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}
