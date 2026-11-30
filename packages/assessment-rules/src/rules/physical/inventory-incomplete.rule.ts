import type { AssessmentFindingV1 } from '@pwt-ms/types';
import type { PhysicalRule } from '../../rule';
import { finding, Inventory, RuleMeta } from './shared';

const META: RuleMeta = { id: 'physical.inventory.incomplete', version: 1 };

/** Sections whose gaps hide facts the other discovery-time rules depend on. */
export const ASSESSMENT_RELEVANT_SECTIONS = ['disks', 'volumes', 'firmware', 'tpm', 'lvm', 'raid'] as const;

/**
 * One unknown/warning finding when `warnings` has entries with reason 'insufficient-privileges'
 * in any of ASSESSMENT_RELEVANT_SECTIONS; otherwise no finding.
 */
export const inventoryIncompleteRule: PhysicalRule = {
  ...META,
  appliesTo: 'physical',
  evaluate(inv: Inventory): AssessmentFindingV1[] {
    const relevant = new Set<string>(ASSESSMENT_RELEVANT_SECTIONS);
    const gaps = inv.warnings.filter((w) => w.reason === 'insufficient-privileges' && relevant.has(w.section));
    if (gaps.length === 0) return [];
    const sections = [...new Set(gaps.map((w) => w.section))].sort();
    const actions =
      inv.os.family === 'windows'
        ? ['Re-run discovery with an account that is a local administrator on the server (WinRM session with elevated rights).']
        : [
            'Enable "useSudo" for this server and allow passwordless "sudo -n" for the read-only allow-list (dmidecode, lvs/vgs/pvs, ' +
              'mdadm --detail, cryptsetup status), or use a root-equivalent account; then re-run discovery.',
          ];
    return [
      finding(META, {
        result: 'unknown',
        severity: 'warning',
        title: `Inventory incomplete: no privileges to read ${sections.join(', ')}`,
        explanation:
          'Discovery ran without enough privileges to read some sections. Checks that depend on them (disk layout, encryption, ' +
          'boot mode, LVM, RAID) may report unknown or miss problems. Missing values were left empty, not guessed.',
        evidence: {
          sections,
          collectedAs: inv.collectedAs,
          warnings: gaps.map((w) => ({ section: w.section, ref: w.ref, reason: w.reason, message: w.message })),
        },
        correctiveActions: actions,
        ref: null,
      }),
    ];
  },
};
