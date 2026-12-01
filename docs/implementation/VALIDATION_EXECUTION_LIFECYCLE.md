# Validation execution lifecycle

## Scope

The lifecycle applies to the supported migration execution paths. A request receives a new execution id before it is queued. That id is carried by the queue job and binds all validation evidence to one plan execution.

## Gates

1. The executor calls the validation service's internal HMAC-protected plan-suite endpoint for `pre` checks.
2. The suite selects only validations for the same migration project, plan, and phase. No bound checks is a failure; failed, skipped, warning, or unknown results do not pass the gate.
3. The executor persists the execution id on the plan and queues the job only after the pre-suite passes.
4. Hyper-V export/import performs target validation and then runs the `post` suite. A post failure or validation infrastructure error leaves the plan failed and prevents completion.
5. Evidence rows are unique by execution, validation, and phase. Reprocessing the same job returns terminal evidence without invoking the probe again.

## Error boundaries

Validation failures mean a check produced a non-passing result. Infrastructure failures mean the validation boundary or probe could not establish a result. Both fail closed, but the result and executor error preserve the distinction for operators.

## Current verification boundary

The lifecycle is covered by deterministic unit tests and fake adapters. No real Hyper-V, SSH, network probe, deployed HMAC call, Postgres migration drill, or production migration has been performed. Standalone migration still has its existing unimplemented snapshot/transfer steps and is not represented as a successful executor.
