import { createHash } from 'crypto';

export type PlanState =
  | 'draft' | 'assessed' | 'planned' | 'dry-run-running' | 'dry-run-passed' | 'dry-run-failed'
  | 'awaiting-approval' | 'approved' | 'executing' | 'awaiting-cutover-confirmation' | 'cutting-over'
  | 'validating' | 'completed' | 'failed' | 'recovering' | 'recovery-verified' | 'recovery-failed' | 'cancelled';

export type StepState = 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped';
export type FindingResult = 'pass' | 'warn' | 'fail' | 'unknown';

export interface PlanApproval { approverId: string; role: 'admin'; approvedAt: Date; planHash: string; }
export interface ValidationEvidence { id: string; probe: string; result: FindingResult; observedAt: Date; details: Record<string, unknown>; }
export type RecoveryProbe = (plan: EnginePlan) => Promise<ValidationEvidence>;
export interface MigrationStep { ordinal: number; kind: string; status: StepState; attempt: number; checkpoint: Record<string, unknown> | null; evidence: Record<string, unknown> | null; error: string | null; }
export interface EnginePlan { id: string; state: PlanState; planHash: string; approval: PlanApproval | null; steps: MigrationStep[]; validationEvidence: ValidationEvidence[]; }
export interface StepExecutionResult { evidence: Record<string, unknown>; checkpoint?: Record<string, unknown> | null; }
export type StepExecutor = (step: MigrationStep, checkpoint: Record<string, unknown> | null) => Promise<StepExecutionResult>;

export class InvalidTransitionError extends Error {}
export class ApprovalRequiredError extends Error {}
export class EvidenceRequiredError extends Error {}

const transitions: Record<PlanState, readonly PlanState[]> = {
  draft: ['assessed', 'cancelled'], assessed: ['planned', 'cancelled'], planned: ['dry-run-running', 'cancelled'],
  'dry-run-running': ['dry-run-passed', 'dry-run-failed', 'failed'], 'dry-run-passed': ['awaiting-approval', 'cancelled'], 'dry-run-failed': ['planned', 'cancelled'],
  'awaiting-approval': ['approved', 'cancelled'], approved: ['executing', 'cancelled'], executing: ['awaiting-cutover-confirmation', 'validating', 'failed', 'recovering'],
  'awaiting-cutover-confirmation': ['cutting-over', 'cancelled'], 'cutting-over': ['validating', 'failed', 'recovering'], validating: ['completed', 'failed', 'recovering'],
  completed: [], failed: ['executing', 'recovering', 'cancelled'], recovering: ['recovery-verified', 'recovery-failed'], 'recovery-verified': ['planned', 'cancelled'], 'recovery-failed': ['recovering', 'cancelled'], cancelled: [],
};

export function assertTransition(from: PlanState, to: PlanState): void {
  if (!transitions[from].includes(to)) throw new InvalidTransitionError(`Invalid migration plan transition: ${from} → ${to}`);
}

export function hashPlan(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');
}

/** Canonical JSON keeps approval and execution identities stable across object construction order. */
function canonicalize(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, canonicalize(item)]));
  }
  return value;
}

/**
 * Stable execution identity for one approved plan revision. Queue retries and
 * explicit resume requests must address the same validation evidence rather
 * than creating a second execution record.
 */
export function executionIdForPlan(planId: string, planHash: string): string {
  return `exec-${hashPlan({ planId, planHash })}`;
}

/** Reject shell/script execution unless the exact command is explicitly approved. */
export function assertAllowedScript(script: string, allowList: readonly string[]): void {
  if (!allowList.includes(script)) throw new Error(`Script is not on the migration allow-list: ${script}`);
}

export class MigrationEngine {
  transition(plan: EnginePlan, to: PlanState): EnginePlan {
    assertTransition(plan.state, to);
    if (to === 'approved' && !plan.approval) throw new ApprovalRequiredError('An admin approval is required');
    if (to === 'completed' && (plan.validationEvidence.length === 0 || plan.validationEvidence.some((e) => e.result !== 'pass'))) {
      throw new EvidenceRequiredError('Completion requires passing validation evidence');
    }
    return { ...plan, state: to };
  }

  approve(plan: EnginePlan, approverId: string, role: string, now = new Date()): EnginePlan {
    if (role !== 'admin') throw new ApprovalRequiredError('Only an admin can approve a migration plan');
    if (plan.state !== 'awaiting-approval') throw new InvalidTransitionError(`Cannot approve plan in state ${plan.state}`);
    return { ...plan, approval: { approverId, role: 'admin', approvedAt: now, planHash: plan.planHash }, state: 'approved' };
  }

  assertApprovalCurrent(plan: EnginePlan): void {
    if (!plan.approval || plan.approval.planHash !== plan.planHash) throw new ApprovalRequiredError('Plan approval is missing or stale');
  }

  /**
   * Re-run injected probes against the recovered source and record their fresh
   * evidence. Recovery is verified only when every probe returns pass evidence;
   * missing probes, unknown results, failures, and probe exceptions fail closed.
   */
  async verifyRecovery(plan: EnginePlan, probes: readonly RecoveryProbe[]): Promise<EnginePlan> {
    if (plan.state !== 'recovering') throw new InvalidTransitionError(`Cannot verify recovery for plan in state ${plan.state}`);
    if (probes.length === 0) throw new EvidenceRequiredError('Recovery verification requires at least one probe');

    const evidence = await Promise.all(probes.map(async (probe, index): Promise<ValidationEvidence> => {
      try {
        return await probe(plan);
      } catch (error: unknown) {
        return {
          id: `recovery-probe-${index + 1}`,
          probe: 'recovery-probe',
          result: 'unknown',
          observedAt: new Date(),
          // Keep recovery evidence useful for operators without persisting
          // raw transport/command errors that may contain host details or
          // accidentally include sensitive infrastructure data.
          details: { errorType: error instanceof Error ? error.name : 'unknown' },
        };
      }
    }));
    const verified = evidence.every((item) => item.result === 'pass');
    return {
      ...plan,
      validationEvidence: [...plan.validationEvidence, ...evidence],
      state: verified ? 'recovery-verified' : 'recovery-failed',
    };
  }

  startStep(plan: EnginePlan, ordinal: number): EnginePlan {
    const step = plan.steps.find((s) => s.ordinal === ordinal);
    if (!step) throw new Error(`Migration step ${ordinal} not found`);
    if (step.status === 'succeeded') return plan;
    if (plan.state !== 'executing' && plan.state !== 'cutting-over' && plan.state !== 'validating') throw new InvalidTransitionError('Steps can only run during execution');
    return { ...plan, steps: plan.steps.map((s) => s.ordinal === ordinal ? { ...s, status: 'running', attempt: s.attempt + 1, error: null } : s) };
  }

  completeStep(plan: EnginePlan, ordinal: number, evidence: Record<string, unknown>, checkpoint: Record<string, unknown> | null = null): EnginePlan {
    const step = plan.steps.find((s) => s.ordinal === ordinal);
    if (!step) throw new Error(`Migration step ${ordinal} not found`);
    if (step.status !== 'running') throw new InvalidTransitionError(`Cannot complete step ${ordinal} from state ${step.status}`);
    return { ...plan, steps: plan.steps.map((s) => s.ordinal === ordinal ? { ...s, status: 'succeeded', evidence, checkpoint, error: null } : s) };
  }

  failStep(plan: EnginePlan, ordinal: number, error: string, checkpoint: Record<string, unknown> | null = null): EnginePlan {
    const step = plan.steps.find((s) => s.ordinal === ordinal);
    if (!step) throw new Error(`Migration step ${ordinal} not found`);
    if (step.status !== 'running') throw new InvalidTransitionError(`Cannot fail step ${ordinal} from state ${step.status}`);
    return { ...plan, state: 'failed', steps: plan.steps.map((s) => s.ordinal === ordinal ? { ...s, status: 'failed', checkpoint, error } : s) };
  }

  /** Run one idempotent step and retain a resumable checkpoint on failure. */
  async runStep(plan: EnginePlan, ordinal: number, executor: StepExecutor): Promise<EnginePlan> {
    const step = plan.steps.find((candidate) => candidate.ordinal === ordinal);
    if (!step) throw new Error(`Migration step ${ordinal} not found`);
    if (step.status === 'succeeded') return plan;
    const running = this.startStep(plan, ordinal);
    const runningStep = running.steps.find((candidate) => candidate.ordinal === ordinal)!;
    try {
      const result = await executor(runningStep, runningStep.checkpoint);
      return this.completeStep(running, ordinal, result.evidence, result.checkpoint ?? null);
    } catch (error: unknown) {
      return this.failStep(running, ordinal, error instanceof Error ? error.message : String(error), runningStep.checkpoint);
    }
  }
}

export { transitions as PLAN_TRANSITIONS };
