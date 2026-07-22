'use client';

import { Handle, Position, type NodeProps } from '@xyflow/react';

interface PhysicalServerData {
  label: string;
  ipAddress: string;
  osType: string;
  cpuCores: number;
  memoryGb: number;
  status: string;
}

export function PhysicalServerNode({ data, selected }: NodeProps) {
  const d = data as unknown as PhysicalServerData;
  const statusColor =
    d.status === 'online' ? 'bg-green-500' :
    d.status === 'offline' ? 'bg-red-500' : 'bg-yellow-500';

  return (
    <div
      className={`rounded-xl border-2 bg-white px-4 py-3 shadow-sm dark:bg-gray-900 min-w-[160px] ${
        selected ? 'border-brand-500' : 'border-gray-400'
      }`}
    >
      <Handle type="target" position={Position.Top} />
      <div className="flex items-center gap-2">
        <span className="text-lg">🗄️</span>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <p className="text-xs font-bold text-gray-800 dark:text-gray-100 truncate">{d.label}</p>
            <span className={`h-2 w-2 rounded-full flex-shrink-0 ${statusColor}`} />
          </div>
          <p className="text-xs text-gray-400">{d.ipAddress}</p>
        </div>
      </div>
      <div className="mt-2 flex gap-3 text-xs text-gray-500">
        <span>{d.osType}</span>
        <span>{d.cpuCores}C / {d.memoryGb}GB</span>
      </div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}
