import { clsx } from 'clsx';

interface Props {
  assetType: string;
  className?: string;
}

const typeEmoji: Record<string, string> = {
  'server-windows': 'W',
  'server-linux': 'L',
  'vm-vmware': 'V',
  'vm-hyperv': 'H',
  'workstation': 'PC',
  'network-switch': 'SW',
  'network-router': 'RT',
  'firewall': 'FW',
  'nas-storage': 'NAS',
  'cloud-aws': 'AWS',
  'cloud-azure': 'AZ',
  'cloud-gcp': 'GCP',
  'printer': 'PR',
  'unknown': '?',
};

const typeColor: Record<string, string> = {
  'server-windows': 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  'server-linux': 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300',
  'vm-vmware': 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300',
  'vm-hyperv': 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300',
  'cloud-aws': 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300',
  'cloud-azure': 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
  'cloud-gcp': 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
};

export function AssetTypeIcon({ assetType, className }: Props) {
  const label = typeEmoji[assetType] ?? '?';
  const color = typeColor[assetType] ?? 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400';
  return (
    <span
      className={clsx(
        'inline-flex h-8 w-8 items-center justify-center rounded-lg text-xs font-bold',
        color,
        className,
      )}
      title={assetType}
    >
      {label}
    </span>
  );
}
