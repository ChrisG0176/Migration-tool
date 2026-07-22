// ProWinTech Migration Suite — @pwt-ms/discovery-adapters — Hyper-V adapter (WinRM / PowerShell / WMI/CIM)
import type {
  HyperVHost, HyperVVM, HyperVCluster,
  HyperVVirtualSwitch, HyperVStoragePool,
  HyperVVirtualDisk, HyperVNetworkAdapter,
} from '@pwt-ms/types';
import { HyperVCredentials } from '../credentials';
import { DiscoveryConnectionError, DiscoveryAuthError, DiscoveryTimeoutError } from '../errors';
import type { IDiscoveryAdapter, DiscoveryResult, AdapterHealth, DependencyInfo } from '../interface';
import { WinRmClient } from '../winrm/winrm-client';

export interface HyperVInventory {
  host: HyperVHost;
  vms: HyperVVM[];
  clusters: HyperVCluster[];
}

export interface HyperVTopology {
  hostId: string;
  hostname: string;
  virtualSwitches: HyperVVirtualSwitch[];
  vmConnections: Array<{ vmId: string; vmName: string; switches: string[] }>;
  clusterTopology?: { clusterName: string; nodeIds: string[] };
}

// PowerShell scripts executed over WinRM
const PS_GET_HOST_INFO = `
$cs = Get-CimInstance Win32_ComputerSystem
$os = Get-CimInstance Win32_OperatingSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$cpuCount = (Get-CimInstance Win32_Processor).Count
$hv = Get-VMHost -ErrorAction SilentlyContinue
$cluster = Get-Cluster -ErrorAction SilentlyContinue
[PSCustomObject]@{
  Hostname            = $env:COMPUTERNAME
  FQDN                = [System.Net.Dns]::GetHostEntry('').HostName
  OsVersion           = $os.Caption
  OsBuild             = $os.BuildNumber
  CpuModel            = $cpu.Name
  CpuSockets          = $cpuCount
  CpuCoresPerSocket   = $cpu.NumberOfCores
  CpuLogicalProcs     = $cpu.NumberOfLogicalProcessors * $cpuCount
  TotalRamGb          = [math]::Round($cs.TotalPhysicalMemory / 1GB, 2)
  FreeRamGb           = [math]::Round($os.FreePhysicalMemory / 1MB, 2)
  HyperVVersion       = if ($hv) { $hv.HyperVVersion } else { 'N/A' }
  NumaNodes           = (Get-CimInstance Win32_NUMANode -ErrorAction SilentlyContinue).Count
  ClusterName         = if ($cluster) { $cluster.Name } else { '' }
  ScvmmManaged        = $false
} | ConvertTo-Json -Depth 3
`;

const PS_GET_VIRTUAL_SWITCHES = `
Get-VMSwitch | Select-Object Name, SwitchType,
  @{N='ConnectedAdapter';E={$_.NetAdapterInterfaceDescription}},
  @{N='BandwidthMbps';E={if ($_.BandwidthReservationMode -ne 'None') { $_.DefaultFlowMinimumBandwidthMbps } else { 0 }}} |
ConvertTo-Json -Depth 3
`;

const PS_GET_STORAGE_POOLS = `
$pools = @()
$csvs = Get-ClusterSharedVolume -ErrorAction SilentlyContinue
if ($csvs) {
  foreach ($csv in $csvs) {
    $volume = $csv.SharedVolumeInfo[0]
    $pools += [PSCustomObject]@{
      Name    = $csv.Name
      TotalGb = [math]::Round($volume.Partition.Size / 1GB, 2)
      FreeGb  = [math]::Round($volume.Partition.FreeSpace / 1GB, 2)
      Type    = 'CSV'
      Path    = $volume.FriendlyVolumeName
    }
  }
}
Get-VMHost -ErrorAction SilentlyContinue | Select-Object -ExpandProperty VirtualHardDiskPath | ForEach-Object {
  $disk = Get-PSDrive -ErrorAction SilentlyContinue | Where-Object { $_.Root -eq $_ }
  if ($disk) {
    $pools += [PSCustomObject]@{
      Name    = 'Local-' + $_
      TotalGb = [math]::Round(($disk.Used + $disk.Free) / 1GB, 2)
      FreeGb  = [math]::Round($disk.Free / 1GB, 2)
      Type    = 'Local'
      Path    = $_
    }
  }
}
$pools | ConvertTo-Json -Depth 3
`;

const PS_GET_VMS = `
Get-VM | ForEach-Object {
  $vm = $_
  $disks = $vm | Get-VMHardDiskDrive | ForEach-Object {
    [PSCustomObject]@{
      ControllerType     = $_.ControllerType
      ControllerLocation = $_.ControllerLocation
      Path               = $_.Path
      SizeGb             = if (Test-Path $_.Path -ErrorAction SilentlyContinue) { [math]::Round((Get-Item $_.Path).Length / 1GB, 2) } else { 0 }
      Format             = [System.IO.Path]::GetExtension($_.Path).TrimStart('.').ToUpper()
      Dynamic            = $true
    }
  }
  $nics = $vm | Get-VMNetworkAdapter | ForEach-Object {
    [PSCustomObject]@{
      Name                    = $_.Name
      SwitchName              = $_.SwitchName
      MacAddress              = $_.MacAddress
      VlanId                  = if ($_.VlanSetting.OperationMode -eq 'Access') { $_.VlanSetting.AccessVlanId } else { 0 }
      BandwidthMinimumMbps    = $_.BandwidthSetting.MinimumBandwidthMbps
      BandwidthMaximumMbps    = $_.BandwidthSetting.MaximumBandwidthMbps
    }
  }
  $ips = ($vm | Get-VMNetworkAdapter).IPAddresses
  [PSCustomObject]@{
    VMName                     = $vm.VMName
    VMId                       = $vm.VMId.ToString()
    Generation                 = "gen$($vm.Generation)"
    State                      = $vm.State.ToString().ToLower()
    CpuCount                   = $vm.ProcessorCount
    MemoryAssignedGb           = [math]::Round($vm.MemoryAssigned / 1GB, 2)
    MemoryDemandGb             = [math]::Round($vm.MemoryDemand / 1GB, 2)
    MemoryMinimumGb            = [math]::Round($vm.MemoryMinimum / 1GB, 2)
    MemoryMaximumGb            = [math]::Round($vm.MemoryMaximum / 1GB, 2)
    Uptime                     = $vm.Uptime.TotalSeconds
    IntegrationServicesVersion = $vm.IntegrationServicesVersion.ToString()
    CheckpointCount            = ($vm | Get-VMCheckpoint -ErrorAction SilentlyContinue | Measure-Object).Count
    ReplicationState           = $vm.ReplicationState.ToString().ToLower().Replace(' ', '-')
    ReplicationHealth          = $vm.ReplicationHealth.ToString().ToLower()
    VirtualDisks               = $disks
    NetworkAdapters            = $nics
    IpAddresses                = $ips
    GuestOsVersion             = $vm.ConfigurationLocation
  }
} | ConvertTo-Json -Depth 5
`;

const PS_GET_CLUSTER = `
$cluster = Get-Cluster -ErrorAction SilentlyContinue
if (-not $cluster) { '{}' | Write-Output; return }
$nodes = Get-ClusterNode | Select-Object -ExpandProperty Name
$csvs  = Get-ClusterSharedVolume -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name
$vms   = (Get-VM -ErrorAction SilentlyContinue | Measure-Object).Count
$cpus  = (Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum
$ram   = (Get-CimInstance Win32_ComputerSystem | Measure-Object -Property TotalPhysicalMemory -Sum).Sum
[PSCustomObject]@{
  ClusterName   = $cluster.Name
  FQDN          = $cluster.Fqdn
  NodeCount     = $nodes.Count
  NodeNames     = $nodes
  CsvPaths      = $csvs
  QuorumType    = (Get-ClusterQuorum).QuorumType.ToString()
  TotalCpuCores = $cpus
  TotalRamGb    = [math]::Round($ram / 1GB, 2)
  TotalVMs      = $vms
} | ConvertTo-Json -Depth 3
`;

export class HyperVAdapter
  implements IDiscoveryAdapter<HyperVCredentials, HyperVInventory, HyperVTopology>
{
  private makeClient(host: string, creds: HyperVCredentials): WinRmClient {
    return WinRmClient.fromCredentials({
      hostAddress: host,
      username: creds.username,
      password: creds.password,
      domain: creds.domain,
      port: creds.winrmPort,
      useHttps: creds.winrmScheme === 'https',
      timeoutSeconds: creds.timeout ?? 30,
      verifyCert: creds.winrmScheme === 'https' ? (creds.verifyCert ?? true) : undefined,
    });
  }

  private async execPowerShell(host: string, creds: HyperVCredentials, script: string): Promise<string> {
    const client = this.makeClient(host, creds);
    try {
      const { stdout, stderr, exitCode } = await client.executePowerShell(script);
      if (exitCode !== 0 && stderr) {
        throw new Error(`PowerShell exited ${exitCode}: ${stderr.trim()}`);
      }
      return stdout;
    } catch (err) {
      const e = err as Error;
      if (e.message.includes('auth') || e.message.includes('401') || e.message.includes('403')) {
        throw new DiscoveryAuthError(e.message, host, e);
      }
      if (e.message.includes('timed out') || e.message.includes('ETIMEDOUT')) {
        throw new DiscoveryTimeoutError(e.message, host, (creds.timeout ?? 30) * 1000);
      }
      throw new DiscoveryConnectionError(e.message, host, e);
    }
  }

  private parseJson<T>(stdout: string): T {
    const trimmed = stdout.trim();
    if (!trimmed) throw new Error('Empty PowerShell output');
    return JSON.parse(trimmed) as T;
  }

  async health(host: string, creds: HyperVCredentials): Promise<AdapterHealth> {
    const start = Date.now();
    try {
      await this.execPowerShell(host, creds, `$PSVersionTable.PSVersion.ToString() | ConvertTo-Json`);
      return { reachable: true, latencyMs: Date.now() - start };
    } catch (err) {
      return { reachable: false, error: (err as Error).message };
    }
  }

  async validate(host: string, creds: HyperVCredentials): Promise<DiscoveryResult<boolean>> {
    const start = Date.now();
    try {
      const h = await this.health(host, creds);
      return { success: h.reachable, data: h.reachable, durationMs: Date.now() - start, discoveredAt: new Date() };
    } catch (err) {
      return { success: false, data: false, error: (err as Error).message, durationMs: Date.now() - start, discoveredAt: new Date() };
    }
  }

  async discover(host: string, creds: HyperVCredentials): Promise<DiscoveryResult<HyperVInventory>> {
    return this.inventory(host, creds);
  }

  async inventory(host: string, creds: HyperVCredentials): Promise<DiscoveryResult<HyperVInventory>> {
    const start = Date.now();
    try {
      const [hostRaw, switchRaw, storageRaw, vmRaw, clusterRaw] = await Promise.all([
        this.execPowerShell(host, creds, PS_GET_HOST_INFO),
        this.execPowerShell(host, creds, PS_GET_VIRTUAL_SWITCHES),
        this.execPowerShell(host, creds, PS_GET_STORAGE_POOLS),
        this.execPowerShell(host, creds, PS_GET_VMS),
        this.execPowerShell(host, creds, PS_GET_CLUSTER),
      ]);

      const hostInfo = this.parseJson<RawHostInfo>(hostRaw);
      const switches: HyperVVirtualSwitch[] = normaliseArray(this.parseJson<RawSwitch[]>(switchRaw)).map(mapSwitch);
      const pools: HyperVStoragePool[] = normaliseArray(this.parseJson<RawPool[]>(storageRaw)).map(mapPool);
      const rawVms: RawVM[] = normaliseArray(this.parseJson<RawVM[]>(vmRaw));
      const clusterInfo = this.parseJson<RawCluster>(clusterRaw);

      const hostId = `${host}-${Date.now()}`;
      const clusterId = clusterInfo.ClusterName ? `${clusterInfo.ClusterName}-cluster` : undefined;

      const hyHost: HyperVHost = {
        id: hostId,
        migrationProjectId: '',
        hostname: hostInfo.Hostname,
        ipAddress: host,
        fqdn: hostInfo.FQDN,
        osVersion: hostInfo.OsVersion,
        osBuild: String(hostInfo.OsBuild),
        cpuSockets: hostInfo.CpuSockets,
        cpuCoresPerSocket: hostInfo.CpuCoresPerSocket,
        cpuLogicalProcessors: hostInfo.CpuLogicalProcs,
        cpuModel: hostInfo.CpuModel,
        totalRamGb: hostInfo.TotalRamGb,
        freeRamGb: hostInfo.FreeRamGb,
        hypervVersion: hostInfo.HyperVVersion,
        clusterId,
        clusterName: clusterInfo.ClusterName || undefined,
        scvmmManaged: hostInfo.ScvmmManaged,
        numaNodes: hostInfo.NumaNodes || 1,
        virtualSwitches: switches,
        storagePools: pools,
        totalVMs: rawVms.length,
        runningVMs: rawVms.filter((v) => v.State === 'running').length,
        discoveredAt: new Date(),
        metadata: {},
      };

      const vms: HyperVVM[] = rawVms.map((v) => mapVM(v, hostId, clusterId));

      const clusters: HyperVCluster[] = clusterInfo.ClusterName
        ? [
            {
              id: clusterId!,
              migrationProjectId: '',
              clusterName: clusterInfo.ClusterName,
              fqdn: clusterInfo.FQDN || undefined,
              nodeCount: clusterInfo.NodeCount,
              nodeIds: [],
              csvPaths: clusterInfo.CsvPaths ?? [],
              quorumType: clusterInfo.QuorumType,
              totalCpuCores: clusterInfo.TotalCpuCores,
              totalRamGb: clusterInfo.TotalRamGb,
              totalVMs: clusterInfo.TotalVMs,
              discoveredAt: new Date(),
            },
          ]
        : [];

      return {
        success: true,
        data: { host: hyHost, vms, clusters },
        durationMs: Date.now() - start,
        discoveredAt: new Date(),
      };
    } catch (err) {
      return { success: false, error: (err as Error).message, durationMs: Date.now() - start, discoveredAt: new Date() };
    }
  }

  async topology(host: string, creds: HyperVCredentials): Promise<DiscoveryResult<HyperVTopology>> {
    const start = Date.now();
    try {
      const invResult = await this.inventory(host, creds);
      if (!invResult.success || !invResult.data) {
        return { success: false, error: invResult.error, durationMs: Date.now() - start, discoveredAt: new Date() };
      }
      const { host: hyHost, vms, clusters } = invResult.data;
      const topo: HyperVTopology = {
        hostId: hyHost.id,
        hostname: hyHost.hostname,
        virtualSwitches: hyHost.virtualSwitches,
        vmConnections: vms.map((v) => ({
          vmId: v.id,
          vmName: v.vmName,
          switches: v.networkAdapters.map((a) => a.switchName).filter(Boolean),
        })),
        clusterTopology: clusters[0]
          ? { clusterName: clusters[0].clusterName, nodeIds: clusters[0].nodeIds }
          : undefined,
      };
      return { success: true, data: topo, durationMs: Date.now() - start, discoveredAt: new Date() };
    } catch (err) {
      return { success: false, error: (err as Error).message, durationMs: Date.now() - start, discoveredAt: new Date() };
    }
  }

  async dependencies(host: string, creds: HyperVCredentials): Promise<DiscoveryResult<DependencyInfo[]>> {
    const start = Date.now();
    try {
      const invResult = await this.inventory(host, creds);
      if (!invResult.success || !invResult.data) {
        return { success: false, error: invResult.error, durationMs: Date.now() - start, discoveredAt: new Date() };
      }
      const { host: hyHost, vms } = invResult.data;
      const deps: DependencyInfo[] = vms.map((vm) => ({
        sourceHost: vm.vmName,
        targetHost: hyHost.hostname,
        dependencyType: 'hypervisor',
        description: `VM ${vm.vmName} hosted on ${hyHost.hostname}`,
      }));
      return { success: true, data: deps, durationMs: Date.now() - start, discoveredAt: new Date() };
    } catch (err) {
      return { success: false, error: (err as Error).message, durationMs: Date.now() - start, discoveredAt: new Date() };
    }
  }
}

function normaliseArray<T>(v: T | T[]): T[] {
  if (!v) return [];
  return Array.isArray(v) ? v : [v];
}

// ─── Raw response shapes ──────────────────────────────────────────────────────

interface RawHostInfo {
  Hostname: string; FQDN: string; OsVersion: string; OsBuild: number;
  CpuModel: string; CpuSockets: number; CpuCoresPerSocket: number; CpuLogicalProcs: number;
  TotalRamGb: number; FreeRamGb: number; HyperVVersion: string;
  NumaNodes: number; ClusterName: string; ScvmmManaged: boolean;
}

interface RawSwitch {
  Name: string; SwitchType: string; ConnectedAdapter: string; BandwidthMbps: number;
}

interface RawPool {
  Name: string; TotalGb: number; FreeGb: number; Type: string; Path: string;
}

interface RawVM {
  VMName: string; VMId: string; Generation: string; State: string;
  CpuCount: number; MemoryAssignedGb: number; MemoryDemandGb: number;
  MemoryMinimumGb: number; MemoryMaximumGb: number;
  Uptime: number; IntegrationServicesVersion: string; CheckpointCount: number;
  ReplicationState: string; ReplicationHealth: string;
  VirtualDisks: RawDisk[]; NetworkAdapters: RawNic[];
  IpAddresses: string[]; GuestOsVersion: string;
}

interface RawDisk {
  ControllerType: string; ControllerLocation: number; Path: string;
  SizeGb: number; Format: string; Dynamic: boolean;
}

interface RawNic {
  Name: string; SwitchName: string; MacAddress: string;
  VlanId: number; BandwidthMinimumMbps: number; BandwidthMaximumMbps: number;
}

interface RawCluster {
  ClusterName: string; FQDN: string; NodeCount: number; NodeNames: string[];
  CsvPaths: string[]; QuorumType: string; TotalCpuCores: number;
  TotalRamGb: number; TotalVMs: number;
}

// ─── Mappers ──────────────────────────────────────────────────────────────────

function mapSwitch(s: RawSwitch): HyperVVirtualSwitch {
  return {
    name: s.Name,
    switchType: (s.SwitchType as 'External' | 'Internal' | 'Private') ?? 'Internal',
    connectedAdapter: s.ConnectedAdapter || undefined,
    bandwidthMbps: s.BandwidthMbps || undefined,
  };
}

function mapPool(p: RawPool): HyperVStoragePool {
  return {
    name: p.Name,
    totalGb: p.TotalGb,
    freeGb: p.FreeGb,
    type: (p.Type as 'CSV' | 'Local' | 'SAN' | 'SMB') ?? 'Local',
    path: p.Path,
  };
}

function mapDisk(d: RawDisk): HyperVVirtualDisk {
  return {
    controllerType: (d.ControllerType as 'SCSI' | 'IDE') ?? 'SCSI',
    controllerLocation: d.ControllerLocation,
    path: d.Path,
    sizeGb: d.SizeGb,
    format: (d.Format as 'VHD' | 'VHDX' | 'ISO') ?? 'VHDX',
    dynamic: d.Dynamic,
  };
}

function mapNic(n: RawNic): HyperVNetworkAdapter {
  return {
    name: n.Name,
    switchName: n.SwitchName,
    macAddress: n.MacAddress || undefined,
    vlanId: n.VlanId || undefined,
    bandwidthMinimumMbps: n.BandwidthMinimumMbps || undefined,
    bandwidthMaximumMbps: n.BandwidthMaximumMbps || undefined,
  };
}

function mapVM(v: RawVM, hostId: string, clusterId?: string): HyperVVM {
  return {
    id: `${v.VMId}-${Date.now()}`,
    migrationProjectId: '',
    hostId,
    clusterId,
    vmName: v.VMName,
    vmId: v.VMId,
    generation: (v.Generation as 'gen1' | 'gen2') ?? 'gen2',
    state: (v.State.toLowerCase() as 'running' | 'stopped' | 'paused' | 'saved' | 'off' | 'suspended') ?? 'stopped',
    cpuCount: v.CpuCount,
    memoryAssignedGb: v.MemoryAssignedGb,
    memoryDemandGb: v.MemoryDemandGb || undefined,
    memoryDynamicMin: v.MemoryMinimumGb || undefined,
    memoryDynamicMax: v.MemoryMaximumGb || undefined,
    uptime: v.Uptime || undefined,
    integrationServicesVersion: v.IntegrationServicesVersion || undefined,
    checkpointCount: v.CheckpointCount,
    replicationState: (v.ReplicationState as 'not-replicating' | 'primary' | 'replica' | 'test-replica') ?? 'not-replicating',
    replicationHealth: v.ReplicationHealth || undefined,
    virtualDisks: normaliseArray(v.VirtualDisks).map(mapDisk),
    networkAdapters: normaliseArray(v.NetworkAdapters).map(mapNic),
    ipAddresses: v.IpAddresses ?? [],
    discoveredAt: new Date(),
  };
}
