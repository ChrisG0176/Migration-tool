# Hyper-V production prerequisites

This checklist is for the initial ProWinTech Migration Suite release (Hyper-V V2V and
physical-to-Hyper-V workflows). It is an operator prerequisite, not an automated
provisioning script. Values such as host names, certificate thumbprints, addresses and
share paths must be supplied by the infrastructure owner; no environment-specific values
are committed here.

## Scope and trust boundary

- Use a dedicated migration operator account. It must not be Domain Admin.
- On each Hyper-V host, grant the account membership in **Hyper-V Administrators** and
  the minimum remote-management rights required by the organization's policy.
- Keep migration, staging and production networks separated. The migration service and
  build agents must not receive production credentials.
- Use WinRM over HTTPS on TCP 5986 with a certificate whose subject/SAN matches the host
  name used by the service. NTLM over HTTP is a development-only exception and is not a
  production configuration.
- Record the approved source/target host list and the operator identity in the change
  record before registering hosts.

## Hyper-V host checklist

Run the following checks locally on each host in an elevated PowerShell session, then
record the results. Do not paste credentials or private keys into the evidence record.

```powershell
Get-WindowsFeature Hyper-V
Get-Service WinRM
winrm enumerate winrm/config/listener
Get-NetFirewallRule -DisplayGroup 'Windows Remote Management' |
  Select-Object DisplayName, Enabled, Profile, Direction, Action
Get-LocalGroupMember -Group 'Hyper-V Administrators'
Get-VMHost | Select-Object ComputerName, LogicalProcessorCount, MemoryCapacity
```

Required results:

1. The Hyper-V role and management tools are installed.
2. WinRM is running and an HTTPS listener is present on the approved interface.
3. The firewall permits TCP 5986 only from the migration service network (or the
   approved management subnet). Do not open WinRM to the public Internet.
4. The migration operator is in the Hyper-V Administrators group, or an explicitly
   approved equivalent is documented.
5. Host logical CPU, memory, storage paths, switches, VM configuration version and live
   migration settings are known before a target is selected.

## HTTPS certificate and authentication

The certificate must be issued by a trusted internal CA or another approved CA, include
the host FQDN in SAN, be within its validity period, and have Server Authentication
usage. Deploy the issuing chain to the migration service host/container trust store.
Validate from the migration host with the organization's approved TLS and WinRM probe;
do not disable certificate validation to make a connection pass.

The application currently supports NTLM over the HTTPS WinRM path. If the domain adopts
Kerberos later, treat that as a separately tested authentication change. Do not enable
`AllowUnencrypted` as a production workaround. Local Security Policy and LAN Manager
authentication settings must follow the domain baseline; if NTLM is restricted, obtain
an approved Kerberos or service-account design before registering the host.

## Network and name resolution

- DNS forward and reverse records for every registered host must resolve consistently
  from the migration service network.
- The service must reach source and target WinRM HTTPS endpoints on TCP 5986.
- Targets must expose only the approved management and migration paths; the application
  target policy rejects loopback, link-local, metadata, multicast and broadcast targets.
- Hyper-V switch names and target storage paths are case-checked and mapped explicitly in
  the plan. A missing source-to-target switch mapping is a preflight failure.

## Staging share for P2V

Provision a dedicated SMB staging share for converted disks. The share must have:

- capacity for the largest source disk plus conversion headroom;
- encryption in transit where required by policy;
- access limited to the migration operator/service identity and the approved target
  hosts;
- independent malware scanning and backup/retention appropriate to migration artifacts;
- a documented path, quota, owner and cleanup date.

The source is read-only from the migration workflow. Capture artifacts are written to the
staging share and conversion operates on the copy. Never use a production application
share as the staging location. Before a P2V run, test create/read/delete access using a
non-sensitive marker file and record the result.

## Pre-registration acceptance

Do not register a host for a production migration until all of these are attached to the
change record:

- host role (source, target or both), FQDN and owner;
- HTTPS listener and certificate validation evidence;
- firewall and DNS evidence;
- Hyper-V role/group evidence;
- approved storage and virtual-switch mappings;
- staging-share test evidence for P2V;
- backup and rollback owner;
- a lab or staging test result for the exact OS/Hyper-V version combination.

The repository's WinRM and discovery tests use transport fakes and do not prove access to
real hosts. Real-host registration, test connection, discovery, wrong-password handling,
re-sync stability and P2V capture remain operational gates.
