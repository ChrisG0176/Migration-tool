# P2V Implementation — Physical → Hyper-V

Owner: Agent 6 (P2V Migration Engineer); discovery: Agent 3; engine: Agent 4. Service: `apps/backend/standalone-migration` (port 3114).
Status: **design draft — blocked on ADR-008 decision**. Execution currently throws "not implemented" by design (`ecd04fd`).

## 1. Non-negotiable rules
- The platform never shuts down, reboots or changes the configuration of the physical source.
- The source stays as it is until an operator records migration acceptance.
- The existing generated rollback step "Restore pre-migration snapshot on source server" (`standalone-migration.service.ts:121`) is removed. Recovery means "keep using the untouched source".
- Consistency is labelled per disk, never assumed:
  - `crash-consistent`
  - `vss-application-consistent-verified` (VSS writers reported stable, evidence stored)
  - `unknown`
- Boot or driver fixes are applied only to the **converted copy**, never to the source.

## 2. Workflow mapping

| # | Step | Windows sub-workflow | Linux sub-workflow | Evidence |
|---|---|---|---|---|
| 1–3 | Select server; OS and hardware; disks and partitions | M2 Windows provider | M2 Linux provider | Discovery run id |
| 4 | Boot mode | `$env:firmware_type`, `Confirm-SecureBootUEFI` | `/sys/firmware/efi`, `mokutil --sb-state` | Raw output |
| 5 | OS compatibility | Hyper-V supported guest matrix | Same, plus kernel version | Assessment finding |
| 6 | Drivers | Storage controller class and boot-critical drivers | `hv_vmbus`, `hv_storvsc`, `hv_netvsc` in initramfs (`lsinitrd` / `lsinitramfs`) | Findings |
| 7 | Capacity | Used vs allocated per volume against target free space | Same, including LVM | Numbers |
| 8–9 | Plan and approval | Engine | Engine | Approval with plan hash |
| 10 | Capture | ADR-008 option (VSS-based online, e.g. Disk2vhd) | ADR-008 option (LVM snapshot + stream, or dd) | Consistency label, VSS writer state, image hashes |
| 11 | Convert to VHDX | Disk2vhd writes VHDX directly; otherwise `Convert-VHD` on the target host | `qemu-img convert -O vhdx` on the staging host | Output hash, `Test-VHD` |
| 12–14 | VM config, NIC mapping, attach disks | `New-VM` with generation 1 for BIOS or 2 for UEFI; Secure Boot template `MicrosoftWindows` | Gen2 with `MicrosoftUEFICertificateAuthority` template, or Gen1 | `Get-VM` output |
| 15 | Controlled first boot | Start on an isolated or unconnected switch first (default), operator connects afterwards | Same | Heartbeat, console screenshot if available |
| 16–19 | Validate OS, network, storage, services | M6 probes (WinRM into the guest using a guest credential) | M6 probes (SSH) | Probe results |
| 20 | Cutover and acceptance | Operator confirms; the platform does not touch the source; IP/DNS change is the operator's or DNS module's job | Same | Acceptance record |

## 3. Plan model changes (`standalone-migration`)
- **Fields removed or ignored for P2V:** `targetType` other than `hyperv`, plus `region` and `vmSize`.
- **Fields added:**
  - `sourceServerId` (validated against the inventory internal API)
  - `osFamily`
  - `disksSelected[]`
  - `captureMethod`
  - `stagingShare` (UNC path plus credential ref)
  - `targetHostId`, `targetStoragePath`, `vmName`, `generation`, `secureBootTemplate`, `vcpu`, `memoryMb`
  - `nicMappings[]`
  - `guestCredentialId` (used for post-boot probes)

## 4. Known limitations (to be shown in the UI before approval)
- Online Linux capture without LVM is crash-consistent only. Databases must be quiesced by the operator.
- Software RAID (mdadm), dynamic disks, BitLocker-encrypted volumes and SAN boot are flagged unsupported or "manual" in the first release.
- Activation, licensing and hardware-bound software (dongles, MAC-bound licences) may break after P2V. They are listed as findings, not solved.
- Changes on the source after capture are not replicated: there is no delta sync in the first release. The operator decides the freeze window.

## 5. Open questions (ADR-008), needed before M5 starts
1. Is running a temporary capture binary (for example Disk2vhd) on the Windows source acceptable as "not modifying the source"? Is the Sysinternals licence acceptable for commercial MSP use?
2. Where does the staging/conversion host run: the target Hyper-V host (Windows, `Convert-VHD`) or a Linux worker with `qemu-img`?
3. Is offline capture (boot media) in scope as a tracked manual procedure only?
4. Is network bandwidth limiting during capture required?
