---
name: ewai-deliver
description: Deliver or resume an EWAI intent through the complete fourteen-stage Engineering With AI harness. Use whenever a user chooses work, asks to continue an intent, requests planning or implementation, resumes shelf-ready work, or asks to move a feature forward. Enforces durable Markdown, JSON and SQLite state, deterministic phase gates, FitCheck, Build approval, Manual QA, and Retro.
---

# EWAI Deliver

This skill is the only supported route from an EWAI intent into planning, Build, delivery, and learning. A host AI's generic planning mode is not an EWAI Plan and cannot replace a pipeline phase.

When an owner asks for bounded delegation across an exact pool of existing intents, use `$ewai-autonomy` for the off-by-default preview, named grant, run controls and human questions. Keep `$ewai-deliver` as the phase-work route. An autonomy grant cannot replace existing human Build approval, the canonical gate ledger, standards sweep, or separate Manual QA approval.

Resolve the workspace and SPECS root from `.ewai-pipeline/project.json`; all logical `SPECS/...` paths in this contract are relative to that configured root. Never assume the workspace itself or the repository being changed owns SPECS.

## Delivery contract

Before taking delivery action, read [Phase routing](references/phase-routing.md) and [Delivery evidence contracts](references/delivery-evidence.md) completely. They define the purpose, required evidence, and exit condition of every EWAI phase. The project-local contracts returned by `ewai_delivery_required_artefacts` and `ewai_delivery_gate_template` are the executable truth for the current run.

Preserve all fourteen stages, the UI Design and FitCheck adjuncts, shelf/resume semantics, recovery, escalation, branch safety, evidence, Manual QA, and Retro. Never shorten the harness merely to finish within one agent turn. Persist the recovery point and continue in another turn when necessary.

## Start and resume

### Remote project access

When the host reaches a project only through MCP, call `ewai_project_capabilities`
and `ewai_project_preflight` before offering to continue phase work.
For code implementation pass `requireCodeWrites:true`; checks-only readiness does
not imply permission to edit code. Project-owned
`remote_operations` configuration must explicitly enable access and declare named
checks for the phase. Explain missing capabilities immediately. A working tracker
connection is not proof of writable source, writable evidence or executable checks.

Use `ewai_project_read_file` for bounded repository reads. Use
`ewai_project_apply_change` with a stable UUID operation ID and the returned
expected SHA-256; use null only to create a missing file. Evidence paths are relative
to the delivery directory and limited to current-phase authored artefacts. Code
edits require the recorded Build approval, declared task repository/branch/write
set and current execution lease. Protected control records have their own guarded
operations and cannot be written through this interface.

Use `ewai_project_check_start` for a configured check name, then poll
`ewai_project_check_status`. The project machine selects the executable, arguments
and repository. It keeps executing after an MCP client disconnects. Reconnect and
retry identical input with the same operation ID; never generate a fresh ID merely
because the response was lost. A result passes only while its source, standards,
plan and configuration evidence remain current. Canonical phase completion checks
every configured check for that phase; do not treat authored reports as execution
evidence. `ewai_project_check_cancel` requests cancellation; wait for terminal
status. `ewai_project_recover` never redispatches an interrupted command and refuses
to release unknown or still-running execution. Local workers are trusted processes,
not an OS sandbox. Commit, push, PR, merge, Manual QA and release authority remain
separate. See `Docs/remote-project-operations.md` for setup and recovery.

For new delivery, call `ewai_delivery_begin` (or `ewai delivery begin`) for an existing project-owned intent and identify the current host as `tool`/`--tool` (`claude`, `codex`, `grok`, or `antigravity`). Antigravity is invoked through the `agy` CLI. That value defines the orchestrator exclusion boundary. For continuing work, call `ewai_delivery_continue` first. Never reconstruct the next phase from chat memory.

Optional coding-provider settings select the primary agent and distinct secondary/tertiary reviewers. Native model choice is the default; suggestions are advisory. Stop before invocation when permitted-model enforcement is unsupported. Automatic selection must intersect saved pools, configured capabilities and approved grants; settings never grant Build or Manual QA authority. Grok coding, review and proposal modes require their own verified native identity/conformance and private environment authentication. Keep an incomplete or unconfirmed mode visible and recommend a concrete recovery action.

Before substantial repository navigation or truth claims, call `ewai_index_status`; refresh with `ewai_index_refresh` when the index is missing or stale. Use `ewai_index_search` and `ewai_index_graph` for navigation and blast-radius evidence, then verify material claims against source files.

When a file card is already in the conversation, start from that reading. A citation names a record; it does not change the record. A retrospective decides whether a record changes. Prefer `ewai distill` for recognised test and git commands, and hash `full_log` when the command is gate evidence. A health packet is evidence for an intent. Create an intent only through the existing route after a person accepts it. Do not edit SPECS from the index.

Before changing an existing code path, use `ewai index behaviour <repository:path> --json` or `ewai_index_behaviour` to inspect linked claims, acceptance criteria, planned tests and recorded completion evidence across prior intents. Prefer exact repository identity; optional symbol matches retain labelled file-level fallbacks. Use the default compact shared-table summary first; request `--detail` only when support, observations or command metadata are needed. Exact symbol links and evidence needing attention rank before file fallbacks. Plan, Build-task and fresh-context-review packs include a scoped optional historical recheck segment automatically, excluding the current intent; mandatory current contracts retain authority. Impact previews expose the same join as `behaviourContext`, and confirmation requires their exact `previewId`. Saved assessments retain a compact immutable `behaviourSnapshot`. Treat partial coverage, changed hashes, missing records and no matches as uncertainty. Recorded links and current fingerprints do not re-establish semantic support, Manual QA or release. Use the returned evidence to choose what to recheck within the existing review and validity workflow; never create a second truth store or automatically rewrite historical intent evidence.

Before phase work, require agreement among:

- intent Markdown frontmatter;
- the adjacent structured intent JSON record;
- `SPECS/6.Build/<slug>/delivery-state.json`;
- the SQLite operational projection.

If they disagree, stop and reconcile from durable evidence. Do not silently pick a winner.

Read the work item through `ewai_read_work_item` before choosing an action. Treat `item.execution.actions` as the shared decision surface used by the dashboard and MCP:

- invoke only actions whose `permitted` value is true;
- explain structured blockers when an action is false;
- never infer permission from `item.lane`, intent `status`, or a phase label alone;
- allow a draft intent to begin the harness when `beginHarness` is permitted; readiness is established inside Intent;
- honour dependencies at their recorded `required_before` and `required_state`.

At each phase entry, read its required artefacts and gate template. Produce every individual artefact at its specified project-local path. A summary document or passing-looking ledger cannot substitute for missing records.

When the project policy baseline is enabled, use `$ewai-organisation-policy` at Intent and Plan to verify current confirmed design facts, the deterministic evaluation, required named reviews or bounded exceptions, and every control trace. Treat `not-configured` as non-blocking. Policy evidence never grants Build, Manual QA, certification, deployment, release, production-enforcement, or residual-risk authority.

If Intent, Reconcile, Plan, Test Plan, or Pattern Validation exposes a consequential unresolved architecture choice, pause at that exact phase and use `$ewai-architecture` for the smallest useful boundary. Resume only after its relevant proposals are accepted and promoted, or the question is explicitly owned and deferred without violating the current gate. Do not let generic host planning invent architecture, and never postpone a material architecture decision until Build.

## Validation routing and cycles

Read the resolved `validation` snapshot in `SPECS/6.Build/<slug>/delivery-state.json`; do not infer reviewers from whichever CLIs happen to be installed.

For external Plan, Test Plan, and Code validation:

1. Use only providers listed on that phase under `validation.providers`.
2. Never use the recorded orchestrator as its own independent validator.
3. Give each validator the configured `breadth`, `depth`, and `output` boundary.
4. Run no more than `maxCycles` review-and-fix cycles per provider.
5. Save every response and resulting fix evidence under the phase directory.
6. Record each cycle through `ewai_delivery_record_validation_cycle` or `ewai delivery validation-cycle`.
7. Complete only when every selected provider's latest cycle passes. If findings remain at the cycle limit, report the block.

An external phase marked `not-supported` honestly records that no independent reviewer was selected. It never weakens Standards Sweep: use `$ewai-standards-check`, produce `standards-sweep.md`, and confirm accepted SPECS standards regardless of provider availability. Standards compliance cannot be disabled or waived.

## Phase boundaries

Use guarded operations only:

- `ewai_delivery_start_phase`
- `ewai_delivery_record_gate`
- `ewai_delivery_record_validation_cycle`
- `ewai_delivery_complete_phase`
- `ewai_delivery_approve_build`
- `ewai_delivery_approve_manual_qa`

Never mutate a raw phase or status. A phase completes only with its passing EWAI gate ledger and fresh, hashed project evidence. Record meaningful progress events for the dashboard.

New task contracts must set `claim_validation.required=true` and `claim_validation.version=3`. Declare one `completion_requirements` entry per completion name with `evidence_type`: `behaviour`, `configuration`, `command-result` or `review-result`. Default evidence type for undeclared historical tasks is behaviour. Challenge every claim: try a counterexample and record `challenge.attempt` and `challenge.result`, stating whether executed or source-traced. Record `observation.evidence_type`, `expected`, `actual` and `evidence`; configuration does not establish delivered behaviour and a green command proves only its exercised assertions. Unknown/skipped outcomes cannot pass their obligation. During the existing fresh-context review, assess each `completion_evidence` claim individually against specific source, test assertions or observed check results. Emit one `COMPLETION_CHECK:` JSON line per exact name with `status` and `support`; do not infer all claims from a generic passing test. Unsupported, missing or failed claims block integration. New evidence uses `ewai.task-evidence/v3` and binds completion claims to captured review evidence. Historical v1/v2 evidence remains readable, but cannot satisfy a task requiring claim validation. This adds no separate model invocation; it is model-assisted evidence assessment, not Manual QA or release authority.

Plan must produce `build-plan.md`, `destination.md`, the Claim Ledger, Plan Contract, and complete `task-graph.json`. The deterministic task-graph validator checks source records, claim and slice coverage, dependencies, cycles, write-set isolation, branch uniqueness, task contracts, waves, evidence paths, and review/merge ownership. Do not author its passing output manually.

## Persona-led test scenario integration

During Test Plan, use `$ewai-test-scenarios` when personas can materially expand coverage of user journeys, permissions, accessibility, security or privacy, operations, recovery, misuse, adversarial behaviour, or other role-specific concerns. Preparation must show the active persona ensemble and keep authoritative sources, persona hypotheses, and human decisions distinct. Scenario evidence is conditional and additive: do not make `test-scenarios.json` or `test-scenarios.md` a retroactive phase requirement for historical or unrelated deliveries.

During Build, use `$ewai-test-scenarios` when an accepted automated or hybrid scenario applies to the leased task. Build the failing test first, preserve the accepted scenario oracle, and retain traceability from scenario ID to test result. Manual QA, specialist assurance, and representative-user validation remain named human evidence routes and cannot be completed through persona simulation.

For user-interface work, use `$ewai-design-system-apply` during UI Design, then `$ewai-prototype-iteration` to review the plan and produced design with independently selected relevant personas before selecting the runnable prototype. New deliveries must link the immutable application receipt, reviewed plan, and final design cycle through `ewai.prototype-manifest/v3`; historical v1/v2 manifests remain readable but cannot complete a newly stamped v3 UI Design contract. UI Design must include a selected runnable prototype and its project-local prototype manifest. Build cannot use a narrative design document, an unlinked design-system prompt, persona advice, or an unassessed persona finding as a substitute for a prototype decision.

Build approval must be an explicit human decision in the current conversation and a durable approval record. Until then, stop before branch creation or code writing. Manual QA must likewise be explicitly approved before Retro.

## Build task ownership and evidence

After Build is approved and entered, read `item.execution.tasks`. Only a task listed under `item.execution.actions.acquireTask.candidates` may start.

For every task agent:

1. Acquire `ewai_acquire_execution_lease` with the exact task ID, stable owner ID, current tool, and run ID.
2. Keep the private lease token within that worker context; never write it to SPECS, reports, chat, or source control.
3. Work only inside the declared write set and task branch/worktree. The orchestrator remains the only writer for central delivery files, gate ledgers, and merges.
4. Renew the lease at material checkpoints before expiry; do not publish empty heartbeat events.
5. Follow the task's explicit red, green, and refactor contract.
6. In interactive delivery, write both `tasks/<id>/report.md` and the task's `evidence_path` JSON. In AFK delivery, the worker changes only its repository write set and the conductor writes both records centrally from captured execution facts. The JSON must cite captured command outputs and hashes, changed files, declared and actual branch/commit, repository, review evidence, and every planned completion check.
7. Release with the truthful outcome. EWAI will not accept `completed` from narrative alone; structured evidence must validate first.

Execution leases are disposable coordination state. The task graph, report, structured evidence, delivery state, and gate evidence are the durable project record. Never use “claim” to mean task ownership; the Claim Ledger records implementation truth.

Start the intent-level active session with a stable `ownerId`. A different orchestrator cannot silently replace it; finish or explicitly hand off first.

## Unattended Build conductor

When the user explicitly asks EWAI to continue approved Build work to completion without repeated prompts, or while they are away, use the AFK conductor for eligible tasks instead of inventing a host-specific background loop:

1. Call `ewai_afk_preflight` and explain every blocker. Never weaken the task graph to make preflight pass.
2. Confirm the user has already approved Build and understands the bounded scope, provider choice, maximum parallel tasks, and timeout.
3. Call `ewai_afk_start`. Report the durable run ID and how to pause, resume, cancel, and inspect it; do not expose lease tokens or raw prompts.
4. Use `ewai_afk_status` for updates. Translate semantic run/task states into human language rather than streaming model internals.
5. For tasks expected to need several implementation turns, propose an explicit `ralph_loop.allowed: true` with a finite `max_iterations` from 1 to 100 (normally 3) before Build approval. Existing disabled contracts remain single-shot; never expand a recorded task or grant to obtain more attempts.
6. The conductor can continue only a successfully exited, confirmed stopped implementation worker whose declared green check still fails. It keeps the same task worktree, captures each verification output, and rechecks provider/authority/control boundaries on every invocation. The task timeout is shared across its turns, verification, review and post-merge checks. A completion promise never replaces host verification.
7. A blocked run requires attention; diagnose its preserved log/evidence before `ewai_afk_resume`. Never silently retry a worker-reported `EWAI_BLOCKED:` decision, provider error/timeout, unknown termination, stop condition, failed review, scope breach, merge conflict, or post-merge failure.

The conductor is a local Build executor, not a replacement for the fourteen-stage harness. It detects simple and multi-repository topology from the configured `pipeline.yaml`; every task's `repo` must match a configured repository, and exactly one configured repository must contain the configured SPECS root to own durable evidence. The workspace root need not be a Git repository. It creates a missing integration branch from each selected repository's clean current branch, then creates a real task branch/worktree there, leases only ready AFK tasks, limits concurrency to the validated graph, requires a fresh-context review, merges into that repository's declared parent branch in graph order, and runs post-merge checks. It blocks detached heads and refuses to silently switch when the declared integration branch already exists elsewhere. Use `task-graph.json.repository_branches` when repositories have different parent branches. Completion means all eligible Build tasks were integrated; it does not complete the Build phase, Standards Sweep, Test Execute, external validation, Delivery, Manual QA, or Retro.

## Human interaction

Translate control-plane work into warm, semantic progress such as “Validating the plan against project standards” or “Checking what changed since this work was shelved.” Do not make the user learn the command surface. Ask only decisions the evidence cannot answer.

When blocked, retain the exact phase, evidence, questions, and recovery point. When complete, Retro must capture learning and route accepted improvements into project-owned SPECS assets.

## Execution continuity

After an authorised action completes, inspect the saved next action and continue all remaining permitted work. A successful tool call, completed task, progress summary or model turn is not delivery completion. Do not end the interaction just to offer to continue work the owner has already authorised.

Stop for a real blocker, a required human decision, exhausted configured execution budget, cancellation, or the actual agreed completion boundary. Preserve the exact recovery point and explain the reason. Never interpret an earlier Build instruction as Manual QA, deployment, release or acceptance approval.

For eligible approved Build tasks, the conductor provides execution continuity outside individual worker turns. These instructions improve interactive behaviour but cannot restart a native host conversation after its model ends a turn; do not advertise guaranteed unattended completion for the ordinary interactive companion. Phase preparation remains draft-only and stops for its required human review.

## Evidence-derived recovery checkpoint

Use the checkpoint returned by AFK status to present integration/task branches, evidence-validated completed claims, the exact next action and open questions. It is stored atomically in the run record and recomputed on status reads, so changed evidence is never accepted from a stale checkpoint. Reports and guarded action/preflight surfaces remain authoritative; checkpoint output never grants resume, Build, release or acceptance authority. Unknown worker termination requires recovery, and missing/tampered completion evidence requires diagnosis. Present the checkpoint at interruptions and handoffs rather than replaying raw logs.

### Shared project coordination

When `.ewai-pipeline/coordination.json` is present, inspect `ewai coordination status --project . --json` (or `ewai_coordination_status`) before shared delivery. Keep source files, command execution, Docker and Git local; synchronise authored files through Git. Use canonical EWAI operations so central revisions, role checks and fenced leases apply. Never copy SQLite databases between developers or remove a disconnected marker to enable local authority. On source divergence, reconcile Git before explicitly publishing the reviewed revision. Resolve pending operation journals with `ewai coordination recover`; do not repeat a workflow callback whose commit outcome is unknown. Read `Docs/shared-project-coordination.md` for service setup and recovery.

### Correcting an omitted UI classification

If a normal delivery initially skipped UI Design because interface work was not declared, use
`ewai delivery correct-ui-applicability SLUG --project PATH` to preview the bounded correction.
It is available only before Plan or later work starts, with consistent copies/projections,
fresh completed evidence and no active task lease. A verified earlier existing-code correction
may remain; its immutable receipt and completed reconciliation are preserved.

Apply only with the owner's explicit confirmation, named approval, reason and the current
`--expected-state-digest`, using `--yes --approved-by NAME --reason TEXT`. The matching
`ewai_delivery_correct_ui_applicability` tool follows the same preview-first contract.
The operation appends a correction receipt and restores only the initial UI obligation.
It does not reset the run, rewind completed phases, approve UI Design or permit Build.
Continue through normal UI Design and prototype gates before planning. Never substitute a
raw status edit, delete/rebegin operation or an autonomous grant for this correction.
