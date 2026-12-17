// ProWinTech Migration Suite — @pwt-ms/types — all shared TypeScript type definitions

export type AssetType =
  | 'server-windows' | 'server-linux' | 'vm-vmware' | 'vm-hyperv'
  | 'vm-proxmox' | 'router' | 'switch-l2' | 'switch-l3' | 'firewall'
  | 'storage-nas' | 'storage-san' | 'dns-zone' | 'ad-domain'
  | 'cloud-vm' | 'cloud-vnet' | 'cloud-dns' | 'printer' | 'ups' | 'unknown';

export type DiscoveryMethod = 'snmp' | 'wmi' | 'ssh' | 'ldap' | 'vcenter'
  | 'hyperv' | 'azure' | 'aws' | 'gcp' | 'nmap-xml' | 'csv' | 'manual';

export interface AssetMetadata {
  osVersion?: string; roles?: string[]; services?: string[]; openPorts?: number[];
  domain?: string; manufacturer?: string; model?: string; cpuCores?: number;
  ramGb?: number; diskTb?: number; vmwareTools?: string; snapshotCount?: number;
  snapshotAgeDays?: number; [key: string]: unknown;
}

export interface Asset {
  id: string; projectId: string; hostname: string; ipAddress: string;
  macAddress?: string; assetType: AssetType; discoverySource: DiscoveryMethod;
  metadata: AssetMetadata; tags: string[]; createdAt: Date; updatedAt: Date;
}

export type TopologyLayer = 'l2' | 'l3' | 'application' | 'security';
export type TopologyLayout = 'hierarchical' | 'geographic' | 'logical' | 'force';
export type SnapshotType = 'source' | 'target' | 'checkpoint' | 'auto';

export interface Annotation {
  id: string; text: string; authorId: string;
  severity: 'info' | 'warning' | 'risk'; createdAt: Date;
}

export interface TopologyNode {
  id: string; type: AssetType; label: string; position: { x: number; y: number };
  data: {
    ip?: string; vlan?: string[]; roles?: string[];
    status?: 'source' | 'target' | 'both';
    healthStatus?: 'healthy' | 'warning' | 'critical' | 'unknown';
    annotations?: Annotation[];
  };
}

export interface TopologyEdge {
  id: string; source: string; target: string;
  data: { protocol?: string; port?: string; bandwidth?: string; encrypted?: boolean };
}

export interface TopologyGraph {
  nodes: TopologyNode[]; edges: TopologyEdge[];
  metadata: { layout: TopologyLayout; activeLayer: TopologyLayer };
}

export type WaveStatus = 'planned' | 'pre-checks' | 'in-progress'
  | 'post-validation' | 'complete' | 'rolled-back' | 'paused';
export type MigrationType = 'dc' | 'dns' | 'ad' | 'vm' | 'cloud';
export type ProjectType = MigrationType | 'install-wizard' | 'troubleshoot' | 'assessment';
export type ProjectStatus = 'active' | 'complete' | 'archived' | 'on-hold';

export interface RollbackStep {
  order: number; action: string; command?: string;
  estimatedMinutes: number; responsibleRole: string;
}

export interface CheckResult {
  check: string; status: 'pass' | 'fail' | 'warn' | 'skip';
  detail?: string; timestamp: Date; durationMs?: number;
}

export interface MigrationWave {
  id: string; projectId: string; waveNumber: number; name: string;
  status: WaveStatus; plannedCutover?: Date; actualCutover?: Date;
  rollbackSteps: RollbackStep[]; assignedEngineerId?: string;
}

export interface WaveAsset {
  id: string; waveId: string; assetId: string; migrationStatus: WaveStatus;
  preCheckResults: CheckResult[]; postCheckResults: CheckResult[]; notes?: string;
}

export type DnsProvider = 'bind' | 'windows-dns' | 'route53' | 'cloudflare' | 'azure-dns' | 'gcp-dns';
export type DnsRecordType = 'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'NS' | 'SRV' | 'PTR' | 'CAA';

export interface DnsRecord {
  name: string; type: DnsRecordType; value: string; ttl: number; priority?: number;
}

export interface DnsZoneDiff {
  added: DnsRecord[]; removed: DnsRecord[];
  changed: { before: DnsRecord; after: DnsRecord }[];
}

export interface PropagationResult {
  resolver: string; resolverIp: string; region: string; records: string[];
  propagated: boolean; latencyMs: number; checkedAt: Date;
}

export type AiProvider = 'claude' | 'openai' | 'ollama' | 'azure-openai';

export interface AiBackendConfig {
  provider: AiProvider; model?: string; endpoint?: string; apiKey?: string;
}

export interface RunbookContext {
  migrationType: MigrationType; waveNumber: number; waveName: string;
  assets: Asset[]; executionOrder: string[];
  preCheckResults: Record<string, CheckResult[]>;
  targetEnvironment: 'on-prem' | 'azure' | 'aws' | 'gcp' | 'hybrid';
  similarRunbooks?: string[]; engineerNotes?: string;
}

export interface RunbookOutput {
  contentMd: string; riskScore: number; riskFactors: string[];
  mitigations: string[]; estimatedMinutes: number;
  generatedBy: AiProvider; generatedAt: Date;
}

export interface RiskAssessment {
  riskScore: number; riskFactors: string[]; mitigations: string[]; estimatedMinutes: number;
}

export type UserRole = 'nf-admin' | 'nf-senior' | 'nf-engineer' | 'nf-readonly';

export interface Client {
  id: string; name: string; domain: string; industry?: string;
  contactName?: string; contactEmail?: string;
  aiBackendConfig: AiBackendConfig; tags: string[];
  createdAt: Date; updatedAt: Date;
}

export interface Project {
  id: string; clientId: string; name: string; description?: string;
  type: ProjectType; status: ProjectStatus;
  assignedEngineerIds: string[]; createdAt: Date; updatedAt: Date;
}

export interface TeamMember {
  id: string; email: string; name: string; role: UserRole;
  avatarUrl?: string; createdAt: Date;
}

export type EnvironmentSize = 'smb' | 'midmarket' | 'enterprise' | 'branch';

export interface Subnet {
  network: string; cidr: number; gateway: string; broadcast: string;
  firstUsable: string; lastUsable: string; totalHosts: number;
  purpose: string; vlanId?: number; vlanName?: string;
}

export interface IpPlan {
  baseNetwork: string; subnets: Subnet[]; totalAddressSpace: string; unusedSpace: string;
}

export interface GpoBaseline {
  accountLockout: { threshold: number; duration: number; observationWindow: number };
  passwordPolicy: { minLength: number; complexity: boolean; maxAge: number; history: number };
  auditPolicy: Record<string, string>;
  rdpPolicy: { timeout: number; nla: boolean; encryption: string };
  usbPolicy: { removableStorage: string; cdRom: string };
  firewallBaseline: { domain: string; private: string; public: string };
}

export interface OuNode {
  name: string; path: string; linkedGpos: string[]; children: OuNode[];
}

export interface DiagnosticResult {
  tool: string; input: Record<string, unknown>; output: unknown;
  durationMs: number; timestamp: Date; engineerNote?: string;
  status: 'success' | 'error' | 'timeout';
}

export interface RcaOutput {
  rootCause: string; confidence: number; evidence: string[];
  recommendedFix: string[]; preventionSteps: string[]; generatedAt: Date;
}

export type SupportedLocale = 'en' | 'de' | 'fr' | 'es' | 'it' | 'nl' | 'pt';

export interface I18nMeta {
  locale: SupportedLocale; label: string; flag: string; rtl: boolean;
}

export const SUPPORTED_LOCALES: Record<SupportedLocale, I18nMeta> = {
  en: { locale: 'en', label: 'English',    flag: 'GB', rtl: false },
  de: { locale: 'de', label: 'Deutsch',    flag: 'DE', rtl: false },
  fr: { locale: 'fr', label: 'Francais',   flag: 'FR', rtl: false },
  es: { locale: 'es', label: 'Espanol',    flag: 'ES', rtl: false },
  it: { locale: 'it', label: 'Italiano',   flag: 'IT', rtl: false },
  nl: { locale: 'nl', label: 'Nederlands', flag: 'NL', rtl: false },
  pt: { locale: 'pt', label: 'Portugues',  flag: 'PT', rtl: false },
};

// ─── Migration Center ─────────────────────────────────────────────────────────

export type MigrationScenario =
  | 'onprem-to-onprem'
  | 'onprem-to-cloud'
  | 'onprem-to-datacenter'
  | 'cloud-to-cloud'
  | 'cloud-to-onprem';

export type MigrationCategory =
  | 'active-directory' | 'vmware' | 'hyperv' | 'standalone-servers'
  | 'cloud' | 'storage' | 'sql' | 'exchange' | 'dns' | 'dhcp' | 'applications';

export type MigrationProjectStatus =
  | 'draft' | 'discovery' | 'planning' | 'validation' | 'approved'
  | 'executing' | 'monitoring' | 'completed' | 'failed' | 'rolled-back' | 'on-hold';

export type MigrationPhaseStatus =
  | 'pending' | 'in-progress' | 'completed' | 'failed' | 'paused' | 'cancelled' | 'rolled-back';

export type MigrationTaskStatus =
  | 'pending' | 'queued' | 'in-progress' | 'completed' | 'failed' | 'skipped' | 'retrying';

export type ValidationStatus = 'pending' | 'running' | 'passed' | 'failed' | 'warning' | 'skipped';

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export type DependencyType =
  | 'network' | 'dns' | 'authentication' | 'database' | 'application'
  | 'storage' | 'certificate' | 'service' | 'configuration';

export type MigrationSubScenario =
  // On-Prem → On-Prem
  | 'physical-to-physical' | 'physical-to-vmware' | 'physical-to-hyperv'
  | 'vmware-to-vmware' | 'vmware-to-hyperv' | 'hyperv-to-vmware' | 'hyperv-to-hyperv'
  // On-Prem → Cloud
  | 'onprem-to-azure' | 'onprem-to-aws' | 'onprem-to-gcp'
  // On-Prem → Datacenter
  | 'onprem-to-colocation' | 'onprem-to-hosted-vmware' | 'onprem-to-hosted-hyperv' | 'onprem-to-private-cloud'
  // Cloud → Cloud
  | 'azure-to-aws' | 'aws-to-azure' | 'azure-to-gcp' | 'gcp-to-azure' | 'aws-to-gcp' | 'gcp-to-aws'
  // Cloud → On-Prem
  | 'azure-to-vmware' | 'azure-to-hyperv' | 'aws-to-vmware' | 'aws-to-hyperv' | 'gcp-to-vmware' | 'gcp-to-hyperv';

export type ServerOsType = 'windows' | 'linux' | 'bare-metal';

export type HyperVGeneration = 'gen1' | 'gen2';
export type HyperVVMState = 'running' | 'stopped' | 'paused' | 'saved' | 'off' | 'suspended' | 'unknown';
export type HyperVReplicationState = 'not-replicating' | 'primary' | 'replica' | 'test-replica' | 'unknown';

export type CloudProvider = 'azure' | 'aws' | 'gcp';

export type MigrationWorkflowPhase =
  | 'discovery' | 'inventory' | 'dependency-analysis' | 'risk-assessment'
  | 'migration-planning' | 'validation' | 'execution' | 'monitoring'
  | 'verification' | 'reporting' | 'completion';

// ─── Migration Project ────────────────────────────────────────────────────────

export interface MigrationProject {
  id: string;
  projectId: string;
  name: string;
  description?: string;
  scenario: MigrationScenario;
  subScenario: MigrationSubScenario;
  categories: MigrationCategory[];
  status: MigrationProjectStatus;
  currentPhase: MigrationWorkflowPhase;
  sourceEnvironment: EnvironmentDescriptor;
  targetEnvironment: EnvironmentDescriptor;
  assignedEngineerIds: string[];
  scheduledCutover?: Date;
  estimatedDowntimeMinutes?: number;
  riskLevel?: RiskLevel;
  riskScore?: number;
  metadata: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface EnvironmentDescriptor {
  type: 'on-premises' | 'cloud' | 'datacenter' | 'hybrid';
  provider?: CloudProvider;
  location?: string;
  datacenterName?: string;
  networkCidr?: string;
  domainName?: string;
  description?: string;
}

export interface MigrationPhase {
  id: string;
  migrationProjectId: string;
  phase: MigrationWorkflowPhase;
  status: MigrationPhaseStatus;
  startedAt?: Date;
  completedAt?: Date;
  durationMinutes?: number;
  notes?: string;
  completionPercent: number;
}

export interface MigrationTask {
  id: string;
  migrationProjectId: string;
  phaseId: string;
  title: string;
  description?: string;
  status: MigrationTaskStatus;
  assignedEngineerId?: string;
  priority: number;
  dependsOnTaskIds: string[];
  estimatedMinutes?: number;
  actualMinutes?: number;
  startedAt?: Date;
  completedAt?: Date;
  errorMessage?: string;
  retryCount: number;
  metadata: Record<string, unknown>;
}

export interface MigrationExecution {
  id: string;
  migrationProjectId: string;
  taskId: string;
  status: MigrationTaskStatus;
  startedAt: Date;
  completedAt?: Date;
  output?: string;
  errorMessage?: string;
  executedBy: string;
  rollbackAvailable: boolean;
}

export interface MigrationValidation {
  id: string;
  migrationProjectId: string;
  taskId?: string;
  validationType: string;
  description: string;
  status: ValidationStatus;
  result?: string;
  expectedValue?: string;
  actualValue?: string;
  runAt?: Date;
  durationMs?: number;
}

export interface MigrationCheckpoint {
  id: string;
  migrationProjectId: string;
  phase: MigrationWorkflowPhase;
  label: string;
  stateSnapshot: Record<string, unknown>;
  createdAt: Date;
  createdBy: string;
}

export interface MigrationRollback {
  id: string;
  migrationProjectId: string;
  checkpointId?: string;
  triggeredBy: string;
  reason: string;
  status: 'pending' | 'in-progress' | 'completed' | 'failed';
  steps: RollbackStep[];
  startedAt?: Date;
  completedAt?: Date;
}

// ─── Infrastructure Inventory ─────────────────────────────────────────────────

export interface InventorySummary {
  totalCpu: number;
  totalRamGb: number;
  totalDiskTb: number;
  totalVMs: number;
  totalPhysicalServers: number;
  totalClusters: number;
  byPlatform: Record<string, number>;
  byStatus: Record<string, number>;
}

// ─── Hyper-V ──────────────────────────────────────────────────────────────────
// The legacy HyperVHost/HyperVVM/... shapes were removed in M1 (2026-11-19);
// the discovery contract below is the only Hyper-V inventory model.

// ─── Hyper-V discovery contract (Milestone 1, frozen 2026-11-18) ─────────────
// Owner: Lead Architect. Adapter output (packages/discovery-adapters) and the
// migration-center entities/API both follow these shapes. Values that could not
// be collected are `null`, never invented defaults. See
// docs/implementation/IMPLEMENTATION_PLAN.md §4a.

export type HyperVHostRole = 'source' | 'target' | 'both';

export type HyperVConnectionStatus =
  | 'unknown'
  | 'ok'
  | 'auth-failed'
  | 'unreachable'
  | 'timeout'
  | 'hyperv-role-missing'
  | 'error';

export type DiscoveryErrorType =
  | 'auth'
  | 'timeout'
  | 'connection'
  | 'hyperv-role-missing'
  | 'remote-script'
  | 'parse'
  /** M2: the SSH host key differs from the pinned fingerprint (possible MITM). Never retried. */
  | 'host-key-mismatch'
  /** M2: the server answered, but its OS is not the registered family or is too old to inventory. */
  | 'unsupported-os'
  | 'unknown';

export type DiscoveryRunTrigger = 'manual' | 'scheduled' | 'test-connection';
export type DiscoveryRunStatus = 'queued' | 'running' | 'succeeded' | 'partial' | 'failed';

/** Host-level settings that decide which V2V strategies are possible (ADR-007). */
export interface HyperVHostCapabilities {
  liveMigrationEnabled: boolean | null;
  liveMigrationAuthType: 'CredSSP' | 'Kerberos' | null;
  maxSimultaneousLiveMigrations: number | null;
  useAnyNetworkForMigration: boolean | null;
  migrationNetworks: string[];
  supportedVmConfigVersions: string[];
  defaultVmConfigVersion: string | null;
  defaultVirtualMachinePath: string | null;
  defaultVirtualHardDiskPath: string | null;
  /** Explicit guest capability evidence; absent means unknown, never universal support. */
  supportedGuestOs?: HyperVGuestCapabilityV1[] | null;
}

export interface HyperVGuestCapabilityV1 {
  family: 'windows' | 'linux';
  /** Lower-case os-release IDs. Omitted means every distribution in the family. */
  distributionIds?: string[] | null;
}

/** Local volume, CSV or SMB share usable for VM storage, with capacity. */
export interface HyperVHostStorageLocation {
  name: string;
  path: string;
  type: 'Local' | 'CSV' | 'SMB';
  totalGb: number | null;
  freeGb: number | null;
}

export interface HyperVHostInventoryV1 {
  hostname: string;
  fqdn: string | null;
  osCaption: string | null;
  osBuild: string | null;
  cpuModel: string | null;
  cpuSockets: number | null;
  cpuCoresPerSocket: number | null;
  cpuLogicalProcessors: number | null;
  totalRamGb: number | null;
  freeRamGb: number | null;
  numaNodes: number | null;
  hypervVersion: string | null;
  clusterName: string | null;
  capabilities: HyperVHostCapabilities;
  storage: HyperVHostStorageLocation[];
}

export interface HyperVSwitchInventoryV1 {
  name: string;
  switchType: 'External' | 'Internal' | 'Private';
  netAdapterDescription: string | null;
  allowManagementOs: boolean | null;
  bandwidthReservationMode: string | null;
}

export interface HyperVVmFirmwareV1 {
  generation: 1 | 2;
  /** Gen2 only; null on Gen1 or when not readable. */
  secureBootEnabled: boolean | null;
  secureBootTemplate: string | null;
  tpmEnabled: boolean | null;
  bootOrder: string[];
}

export interface HyperVVmDiskInventoryV1 {
  controllerType: 'SCSI' | 'IDE';
  controllerNumber: number;
  controllerLocation: number;
  /** null for pass-through disks. */
  path: string | null;
  isPassThrough: boolean;
  format: 'VHD' | 'VHDX' | 'VHDSet' | 'Unknown';
  vhdType: 'Fixed' | 'Dynamic' | 'Differencing' | 'Unknown';
  /** Maximum size the guest sees (Get-VHD .Size). */
  virtualSizeGb: number | null;
  /** Current file size on disk (Get-VHD .FileSize). */
  fileSizeGb: number | null;
  parentPath: string | null;
}

export interface HyperVVmNicInventoryV1 {
  name: string;
  switchName: string | null;
  macAddress: string | null;
  isStaticMac: boolean | null;
  vlanMode: 'Untagged' | 'Access' | 'Trunk' | 'Private' | null;
  vlanId: number | null;
  ipAddresses: string[];
}

export interface HyperVVmInventoryV1 {
  /** Hyper-V VMId GUID — stable identity together with the host (ADR-012). */
  vmId: string;
  vmName: string;
  state: HyperVVMState;
  firmware: HyperVVmFirmwareV1;
  configurationVersion: string | null;
  cpuCount: number;
  processorCompatibilityMode: boolean | null;
  dynamicMemoryEnabled: boolean | null;
  memoryAssignedGb: number | null;
  memoryStartupGb: number | null;
  memoryDemandGb: number | null;
  memoryMinimumGb: number | null;
  memoryMaximumGb: number | null;
  uptimeSeconds: number | null;
  integrationServicesVersion: string | null;
  /** null when Get-VMSnapshot failed (with a warning) — never reported as 0. */
  checkpointCount: number | null;
  replicationState: HyperVReplicationState;
  replicationHealth: string | null;
  isClustered: boolean | null;
  /** From KVP exchange (guest-reported); null if integration services are off. */
  guestOsName: string | null;
  guestOsVersion: string | null;
  disks: HyperVVmDiskInventoryV1[];
  nics: HyperVVmNicInventoryV1[];
}

/** Full result of one discovery of one host. */
export interface HyperVDiscoveryResultV1 {
  schemaVersion: 1;
  /** Version tag of the PowerShell script set, recorded on the discovery run. */
  scriptVersion: string;
  host: HyperVHostInventoryV1;
  switches: HyperVSwitchInventoryV1[];
  vms: HyperVVmInventoryV1[];
  /** Non-fatal problems (e.g. one VM's VHD unreadable). Run status becomes 'partial'. */
  warnings: { scope: 'host' | 'vm' | 'disk' | 'switch'; ref: string | null; message: string }[];
  /** SHA-256 (hex) of the raw script outputs concatenated in script order. */
  rawOutputSha256: string;
}

// ─── M2 physical server discovery contract (frozen 2026-11-19) ───────────────
// docs/implementation/IMPLEMENTATION_PLAN.md §4b. Same rules as M1: a value that could not be
// read is null (never a default); non-fatal gaps go into `warnings` and make the run 'partial'.
// Sizes are bytes (integers, as JS numbers; safe up to 8 PiB).

export type PhysicalOsFamily = 'windows' | 'linux';

export type PhysicalConnectionStatus =
  | 'unknown'
  | 'ok'
  | 'auth-failed'
  | 'unreachable'
  | 'timeout'
  | 'host-key-mismatch'
  | 'unsupported-os'
  | 'error';

export type PhysicalBootMode = 'uefi' | 'bios' | 'unknown';
export type PhysicalPartitionStyle = 'gpt' | 'mbr' | 'raw' | 'unknown';
export type PhysicalVolumeEncryption = 'bitlocker' | 'luks' | 'none' | 'unknown';
/** Windows BitLocker protection state; null for non-BitLocker or non-Windows volumes. */
export type PhysicalBitLockerProtectionStatus = 'on' | 'suspended' | 'off' | 'unknown';

/** Why a section of the inventory is missing or incomplete. */
export type PhysicalCollectionGapReason =
  | 'insufficient-privileges' // e.g. no sudo for dmidecode, non-admin for Get-BitLockerVolume
  | 'command-missing' // e.g. lvm2 or mdadm not installed
  | 'command-failed'
  | 'not-applicable'; // e.g. Secure Boot on a BIOS machine

export interface PhysicalDiscoveryWarning {
  /** Inventory section, e.g. 'firmware', 'tpm', 'hardware', 'disks', 'volumes', 'lvm', 'raid', 'nics', 'services', 'features', 'utilisation'. */
  section: string;
  /** Disk key, volume id, NIC name... or null for the whole section. */
  ref: string | null;
  reason: PhysicalCollectionGapReason;
  /** Sanitised: no credentials, no full script text. */
  message: string;
}

export interface PhysicalFirmwareV1 {
  bootMode: PhysicalBootMode;
  /** null = could not be read (e.g. no privileges); false on BIOS machines. */
  secureBootEnabled: boolean | null;
  tpmPresent: boolean | null;
  /** e.g. '2.0', '1.2'. */
  tpmVersion: string | null;
}

export interface PhysicalHardwareV1 {
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  /** true when the "physical" server is itself a VM (P2V of a VM is a V2V case). null = unknown. */
  isVirtual: boolean | null;
  /** e.g. 'hyperv', 'vmware', 'kvm', 'xen', 'virtualbox' when isVirtual. */
  virtualPlatform: string | null;
  cpuModel: string | null;
  cpuSockets: number | null;
  cpuCores: number | null;
  cpuLogicalProcessors: number | null;
  memoryBytes: number | null;
  /** 'x64' | 'arm64' | 'x86' ... as reported. */
  architecture: string | null;
}

export interface PhysicalOsV1 {
  family: PhysicalOsFamily;
  /** 'Microsoft Windows Server 2019 Standard', 'Ubuntu 22.04.4 LTS'. */
  name: string | null;
  /** Windows '10.0.17763'; Linux os-release VERSION_ID. */
  version: string | null;
  /** Windows build incl. UBR '17763.5458'; Linux null. */
  build: string | null;
  /** Linux os-release ID ('ubuntu', 'rhel', 'debian', 'sles'); Windows null. */
  distributionId: string | null;
  kernelVersion: string | null;
  hostname: string | null;
  fqdn: string | null;
  domain: string | null;
  domainJoined: boolean | null;
  lastBootAt: string | null; // ISO 8601
  installedAt: string | null; // ISO 8601
}

export interface PhysicalPartitionV1 {
  /** Partition number on its disk (1-based) or null when unknown. */
  number: number | null;
  offsetBytes: number | null;
  sizeBytes: number | null;
  /** GPT type GUID / MBR type id / Linux parttype, as reported. */
  type: string | null;
  isBoot: boolean | null;
  isSystem: boolean | null;
  /** EFI system partition. */
  isEsp: boolean | null;
  /** Id of the volume (see PhysicalVolumeV1.id) that lives on this partition, if any. */
  volumeId: string | null;
}

export interface PhysicalDiskV1 {
  /**
   * Stable key used by later milestones (P2V disk selection). Windows: 'disk:<UniqueId>' or
   * 'disk:serial:<SerialNumber>', falling back to 'disk:number:<Number>'. Linux: 'disk:wwn:<WWN>',
   * 'disk:serial:<serial>', falling back to 'disk:path:<kname>'. The fallback is flagged by a warning.
   */
  key: string;
  /** Windows disk number; Linux null. */
  number: number | null;
  /** Linux '/dev/sda'; Windows '\\\\.\\PHYSICALDRIVE0'. */
  devicePath: string | null;
  model: string | null;
  serialNumber: string | null;
  /** 'SATA', 'SAS', 'NVMe', 'RAID', 'iSCSI', 'FibreChannel', 'USB', 'Virtual' ... */
  busType: string | null;
  sizeBytes: number | null;
  partitionStyle: PhysicalPartitionStyle;
  isBoot: boolean | null;
  isSystem: boolean | null;
  /** Windows dynamic disk (LDM). Linux always false. null = unknown. */
  isDynamic: boolean | null;
  /** iSCSI/FC LUNs: SAN boot is unsupported for P2V in the first release. */
  isRemote: boolean | null;
  partitions: PhysicalPartitionV1[];
}

export interface PhysicalVolumeV1 {
  /** Windows volume UniqueId / Linux device path ('/dev/mapper/vg0-root', '/dev/sda1'). */
  id: string;
  kind: 'partition' | 'lvm-lv' | 'md-raid' | 'dynamic' | 'other';
  mountPoints: string[];
  driveLetter: string | null;
  label: string | null;
  fileSystem: string | null;
  sizeBytes: number | null;
  freeBytes: number | null;
  encryption: PhysicalVolumeEncryption;
  /** Optional for compatibility with inventories captured before M3-07. */
  bitlockerProtectionStatus?: PhysicalBitLockerProtectionStatus | null;
  /** Disk keys this volume is built on (several for LVM spanning / RAID). */
  diskKeys: string[];
}

export interface PhysicalLvmV1 {
  volumeGroups: { name: string; sizeBytes: number | null; freeBytes: number | null; physicalVolumes: string[] }[];
  logicalVolumes: { volumeGroup: string; name: string; sizeBytes: number | null; devicePath: string | null }[];
}

export interface PhysicalSoftwareRaidV1 {
  /** '/dev/md0' or Windows dynamic-disk mirror/RAID-5 volume id. */
  name: string;
  /** 'raid0' | 'raid1' | 'raid5' | 'mirror' | ... as reported. */
  level: string | null;
  state: string | null;
  memberDevices: string[];
}

export interface PhysicalStorageControllerV1 {
  name: string;
  /** Windows driver service / Linux kernel driver, e.g. 'storahci', 'megasas', 'ahci'. */
  driver: string | null;
  /** 'SATA', 'SAS', 'RAID', 'NVMe', 'SCSI', 'IDE' ... */
  type: string | null;
}

export interface PhysicalNicV1 {
  name: string;
  description: string | null;
  macAddress: string | null;
  ipAddresses: { address: string; prefixLength: number | null }[];
  gateways: string[];
  dnsServers: string[];
  dhcpEnabled: boolean | null;
  speedMbps: number | null;
  connected: boolean | null;
  driver: string | null;
  /** VLAN id when tagged on the OS side. */
  vlanId: number | null;
}

export interface PhysicalServiceV1 {
  name: string;
  displayName: string | null;
  /** 'running' | 'stopped' | 'paused' | 'failed' | ... as reported, lower-case. */
  state: string | null;
  /** 'automatic' | 'automatic-delayed' | 'manual' | 'disabled' | 'enabled' | 'static' ... */
  startMode: string | null;
  account: string | null;
}

/** Linux only: Hyper-V guest drivers present in the running kernel (P2V boot readiness, M3/M5). */
export interface PhysicalHyperVGuestSupportV1 {
  /** Modules currently loaded among hv_vmbus, hv_storvsc, hv_netvsc, hv_utils, hyperv_keyboard, hid_hyperv. */
  modulesLoaded: string[];
  /** Modules available for the running kernel (modules.dep or built-in). */
  modulesAvailable: string[];
}

export interface PhysicalUtilisationV1 {
  sampledAt: string; // ISO 8601
  cpuLoadPercent: number | null;
  memoryUsedBytes: number | null;
}

export interface PhysicalDiscoveryResultV1 {
  schemaVersion: 1;
  scriptVersion: string;
  os: PhysicalOsV1;
  hardware: PhysicalHardwareV1;
  firmware: PhysicalFirmwareV1;
  disks: PhysicalDiskV1[];
  volumes: PhysicalVolumeV1[];
  /** null on Windows or when LVM tools are missing (with a warning). */
  lvm: PhysicalLvmV1 | null;
  softwareRaid: PhysicalSoftwareRaidV1[];
  storageControllers: PhysicalStorageControllerV1[];
  nics: PhysicalNicV1[];
  services: PhysicalServiceV1[];
  /** Windows: installed roles/features (Get-WindowsFeature, server SKUs). Linux: null. */
  installedFeatures: string[] | null;
  /** Linux only; Windows null. */
  hypervGuestSupport: PhysicalHyperVGuestSupportV1 | null;
  utilisation: PhysicalUtilisationV1 | null;
  /** Who the collector ran as and whether it had admin/root rights. */
  collectedAs: { user: string | null; elevated: boolean | null };
  warnings: PhysicalDiscoveryWarning[];
  /** SHA-256 (hex) of the raw command outputs concatenated in collection order. */
  rawOutputSha256: string;
}

// ─── Discovery-time findings (M2-04; rule interface shared with M3) ───────────

export type AssessmentResult = 'pass' | 'warn' | 'fail' | 'unknown';
export type AssessmentSeverity = 'blocker' | 'warning' | 'info';

export interface AssessmentFindingV1 {
  /** Stable rule id, e.g. 'physical.disk.dynamic'. */
  ruleId: string;
  ruleVersion: number;
  result: AssessmentResult;
  severity: AssessmentSeverity;
  title: string;
  /** Plain-language reason, readable by an operator. */
  explanation: string;
  /** The exact inventory facts the rule used (disk key, sizes, OS version...). */
  evidence: Record<string, unknown>;
  correctiveActions: string[];
  /** Disk key / volume id / NIC name the finding is about, or null for the server. */
  ref: string | null;
}

// ─── Standalone Server ────────────────────────────────────────────────────────

export interface StandaloneServer {
  id: string;
  migrationProjectId: string;
  hostname: string;
  fqdn?: string;
  ipAddresses: string[];
  macAddresses: string[];
  osType: ServerOsType;
  osName: string;
  osVersion: string;
  osBuild?: string;
  cpuModel: string;
  cpuCores: number;
  cpuLogicalProcessors: number;
  totalRamGb: number;
  totalDiskGb: number;
  disks: ServerDisk[];
  networkInterfaces: ServerNetworkInterface[];
  windowsRoles?: string[];
  windowsFeatures?: string[];
  installedSoftware: InstalledSoftware[];
  runningServices: RunningService[];
  scheduledTasks: ScheduledTask[];
  certificates: ServerCertificate[];
  localUsers: LocalUser[];
  localGroups: LocalGroup[];
  networkShares: NetworkShare[];
  printers: PrinterInfo[];
  iisConfig?: IisConfig;
  sqlInstances?: SqlInstance[];
  domain?: string;
  domainJoined: boolean;
  discoveredAt: Date;
  metadata: Record<string, unknown>;
}

export interface ServerDisk {
  diskNumber: number;
  model?: string;
  sizeGb: number;
  freeGb?: number;
  type: 'HDD' | 'SSD' | 'NVMe' | 'Virtual' | 'Unknown';
  interface?: string;
  partitions: DiskPartition[];
}

export interface DiskPartition {
  letter?: string;
  label?: string;
  sizeGb: number;
  freeGb?: number;
  fileSystem: string;
  mountPoint?: string;
}

export interface ServerNetworkInterface {
  name: string;
  macAddress: string;
  ipAddresses: string[];
  gateway?: string;
  dnsServers: string[];
  speed?: number;
  connected: boolean;
  dhcp: boolean;
}

export interface InstalledSoftware {
  name: string;
  version?: string;
  vendor?: string;
  installDate?: string;
  installLocation?: string;
}

export interface RunningService {
  name: string;
  displayName: string;
  status: 'running' | 'stopped' | 'paused' | 'starting' | 'stopping';
  startType: 'automatic' | 'manual' | 'disabled' | 'automatic-delayed';
  account?: string;
  executable?: string;
  dependencies: string[];
}

export interface ScheduledTask {
  name: string;
  path: string;
  status: string;
  lastRun?: Date;
  nextRun?: Date;
  triggers: string[];
  actions: string[];
  runAs?: string;
}

export interface ServerCertificate {
  subject: string;
  issuer: string;
  thumbprint: string;
  notBefore: Date;
  notAfter: Date;
  store: string;
  hasPrivateKey: boolean;
  dnsNames: string[];
}

export interface LocalUser {
  name: string;
  fullName?: string;
  enabled: boolean;
  passwordRequired: boolean;
  lastLogin?: Date;
}

export interface LocalGroup {
  name: string;
  description?: string;
  members: string[];
}

export interface NetworkShare {
  name: string;
  path: string;
  description?: string;
  permissions: SharePermission[];
}

export interface SharePermission {
  principal: string;
  access: 'Read' | 'Change' | 'Full';
}

export interface PrinterInfo {
  name: string;
  driverName?: string;
  portName?: string;
  shared: boolean;
  shareName?: string;
  default: boolean;
}

export interface IisConfig {
  version?: string;
  sites: IisSite[];
  applicationPools: IisApplicationPool[];
}

export interface IisSite {
  name: string;
  id: number;
  state: string;
  bindings: string[];
  applicationPool: string;
  physicalPath: string;
}

export interface IisApplicationPool {
  name: string;
  state: string;
  managedRuntimeVersion: string;
  managedPipelineMode: string;
  identity: string;
}

export interface SqlInstance {
  instanceName: string;
  version: string;
  edition: string;
  serviceState: string;
  databases: string[];
  port: number;
  authentication: 'Windows' | 'Mixed';
}

// ─── Cloud Resource ───────────────────────────────────────────────────────────

export interface CloudResource {
  id: string;
  migrationProjectId: string;
  provider: CloudProvider;
  resourceId: string;
  resourceType: string;
  name: string;
  region: string;
  resourceGroup?: string;
  tags: Record<string, string>;
  properties: Record<string, unknown>;
  monthlyCostEstimate?: number;
  discoveredAt: Date;
}

// ─── Dependency Graph ─────────────────────────────────────────────────────────

export interface DependencyNode {
  assetId: string;
  assetType: string;
  hostname: string;
  criticality: 'critical' | 'high' | 'medium' | 'low';
}

export interface DependencyEdge {
  sourceId: string;
  targetId: string;
  dependencyType: DependencyType;
  description?: string;
  port?: number;
  protocol?: string;
}

/** Optional connection evidence emitted by discovery collectors. */
export interface DependencyConnectionObservation {
  sourceId: string;
  targetId: string;
  dependencyType?: DependencyType;
  port?: number;
  protocol?: string;
  confidence?: number;
}

export interface DependencyGraph {
  id: string;
  migrationProjectId: string;
  nodes: DependencyNode[];
  edges: DependencyEdge[];
  circularDependencies: string[][];
  isolatedNodes: string[];
  generatedAt: Date;
}

// ─── Risk Assessment ──────────────────────────────────────────────────────────

export interface RiskFactor {
  id: string;
  category: string;
  title: string;
  description: string;
  likelihood: 1 | 2 | 3 | 4 | 5;
  impact: 1 | 2 | 3 | 4 | 5;
  score: number;
  level: RiskLevel;
  mitigations: string[];
  affectedAssets: string[];
}

export interface RiskAssessmentReport {
  id: string;
  migrationProjectId: string;
  overallScore: number;
  overallLevel: RiskLevel;
  factors: RiskFactor[];
  criticalBlockers: string[];
  recommendations: string[];
  complexityScore: number;
  estimatedDowntimeMinutes: number;
  generatedAt: Date;
  generatedBy: AiProvider | 'manual';
}

// ─── AI Recommendations ───────────────────────────────────────────────────────

export interface AiRecommendation {
  id: string;
  migrationProjectId: string;
  type:
    | 'migration-summary' | 'infrastructure-summary' | 'dependency-report'
    | 'risk-analysis' | 'migration-runbook' | 'rollback-plan'
    | 'validation-checklist' | 'post-migration-tasks'
    | 'executive-summary' | 'technical-summary';
  title: string;
  contentMd: string;
  provider: AiProvider;
  promptTokens: number;
  completionTokens: number;
  modelUsed: string;
  generatedAt: Date;
  metadata: Record<string, unknown>;
}

// ─── Migration Report ─────────────────────────────────────────────────────────

export interface MigrationReport {
  id: string;
  migrationProjectId: string;
  reportType:
    | 'infrastructure-inventory' | 'migration-plan' | 'validation-results'
    | 'risk-report' | 'runbook' | 'executive-report'
    | 'technical-report' | 'topology-diagram' | 'completion-summary';
  title: string;
  contentMd: string;
  format: 'markdown' | 'docx' | 'pdf' | 'json' | 'csv' | 'zip';
  exportUrl?: string;
  generatedAt: Date;
  metadata: Record<string, unknown>;
}

// ─── Hyper-V Migration Plan ───────────────────────────────────────────────────

export type HyperVMigrationMethod =
  | 'live-migration' | 'storage-migration' | 'export-import'
  | 'replica-failover' | 'shared-nothing-live';

export interface HyperVMigrationPlan {
  id: string;
  migrationProjectId: string;
  tenantId?: string | null;
  sourceHostId: string;
  targetHostId: string;
  vmIds: string[];
  method: HyperVMigrationMethod;
  /** Shared, operator-provisioned staging path for export/import workflows. */
  transferPath?: string | null;
  scheduledStart?: Date;
  estimatedDurationMinutes: number;
  storageMapping: StorageMapping[];
  networkMapping: NetworkMapping[];
  validationChecks: string[];
  rollbackPlan: RollbackStep[];
  status: MigrationPhaseStatus;
}

export interface StorageMapping {
  sourceStoragePool: string;
  targetStoragePool: string;
  sourceVmIds: string[];
}

export interface NetworkMapping {
  sourceSwitch: string;
  targetSwitch: string;
  vlanMapping?: Record<string, number>;
}

// ─── Standalone Server Migration Plan ─────────────────────────────────────────

export interface StandaloneMigrationPlan {
  id: string;
  migrationProjectId: string;
  sourceServerId: string;
  targetType: 'physical' | 'vmware' | 'hyperv' | 'azure' | 'aws' | 'gcp' | 'datacenter';
  targetSpec: TargetServerSpec;
  rolesToMigrate: string[];
  applicationsToMigrate: string[];
  estimatedDurationMinutes: number;
  bandwidthRequiredMbps?: number;
  storageRequiredGb: number;
  networkMapping: NetworkMapping[];
  validationChecks: string[];
  rollbackPlan: RollbackStep[];
  status: MigrationPhaseStatus;
}

export interface TargetServerSpec {
  cpuCores: number;
  ramGb: number;
  diskGb: number;
  osType: ServerOsType;
  osVersion?: string;
  region?: string;
  vmSize?: string;
}

// ─── Cloud Migration Estimation ────────────────────────────────────────────────

export interface CloudReadinessAssessment {
  migrationProjectId: string;
  assets: CloudReadinessItem[];
  totalMonthlyCostEstimate: number;
  bandwidthRequiredGbps: number;
  estimatedMigrationDays: number;
  readinessScore: number;
  blockers: string[];
  recommendations: string[];
  generatedAt: Date;
}

export interface CloudReadinessItem {
  assetId: string;
  hostname: string;
  readyForCloud: boolean;
  blockers: string[];
  recommendedVmSize: string;
  estimatedMonthlyCost: number;
  storageGb: number;
  migrationMethod: string;
}

// ─── Dashboard Widgets ────────────────────────────────────────────────────────

export interface MigrationDashboardSummary {
  activeProjects: number;
  completedProjects: number;
  failedProjects: number;
  totalAssets: number;
  discoveredAssets: number;
  pendingValidations: number;
  failedTasks: number;
  completedTasks: number;
  rollbacksTriggered: number;
  avgRiskScore: number;
  estimatedTotalDowntimeMinutes: number;
  recentActivity: ActivityLogEntry[];
}

export interface ActivityLogEntry {
  id: string;
  migrationProjectId: string;
  projectName: string;
  action: string;
  performedBy: string;
  timestamp: Date;
  details?: string;
}
