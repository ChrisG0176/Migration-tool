# Validation plan binding

Validation checks may be associated with a migration plan and lifecycle phase:

- `migrationPlanId` identifies the Hyper-V or standalone migration plan.
- `validationPhase` is `pre` or `post`.
- The binding is optional for legacy project-level checks.

When a plan binding is supplied, list, summary, run-all, and acceptance operations filter by the exact plan and phase. Acceptance fails closed if no checks are bound to the requested plan. The acceptance row records the plan, phase, actor, timestamp, statuses, and waiver evidence.

The database change is additive and nullable so existing project-level validation records remain readable. This increment provides persistence and service/API scoping; binding validation suites automatically to executor lifecycle transitions and live probe evidence remain follow-up work.
