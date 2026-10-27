import { DatabaseSync } from 'node:sqlite';
import { runtimePaths } from './runtime/paths.mjs';
import { isShared } from './coordination/client.mjs';
import { listSharedTasks } from './coordination/leases.mjs';
import { existsSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { sha256 } from './delivery-documents.mjs';
import { validateIntentStateCopies } from './intents.mjs';
import { assertCompletedEvidenceFresh } from './delivery-gates.mjs';
import { safeIntentMutationPath } from './runtime/intent-ownership.mjs';
import { readFileSync } from 'node:fs';
import YAML from 'yaml';

const contract = YAML.parse(readFileSync(new URL('../config/delivery-stages.yaml', import.meta.url), 'utf8'));
const phaseIds = contract.stages.map(stage => stage.id);
const untouched = phase => phase && !phase.startedAt && !phase.gatePath && !phase.gateSha256
  && !phase.artefactPath && !phase.evidencePath && !phase.approvedBy && !phase.approvedAt
  && (phase.iterations ?? 0) === 0 && !(phase.validation?.cycles?.length);

// Shared, deterministic assessment. Files, projections and authoritative leases
// are checked by the caller; this function never writes or expires anything.
export function assessExistingCodeApplicability(state, { blockers = [], leases = [] } = {}) {
  const reasons = [...blockers];
  const refuse = (code, message) => reasons.push({ code, message });
  if (!state || state.schema !== 'ewai.delivery-state/v1' || state.contract !== contract.schema || state.status !== 'in-progress' || state.mode !== 'normal') {
    refuse('applicability-run-ineligible', 'Correction requires an active, normal delivery run.');
    return { permitted: false, blockers: reasons };
  }
  if (!Array.isArray(state.phases) || JSON.stringify(state.phases.map(p => p?.id)) !== JSON.stringify(phaseIds)
    || !Array.isArray(state.adjuncts) || JSON.stringify(state.adjuncts.map(p => p?.id)) !== JSON.stringify(['ui-design', 'fit-check'])
    || !Array.isArray(state.humanGates) || JSON.stringify(state.humanGates.map(p => p?.id)) !== JSON.stringify(['manual-qa'])) {
    refuse('applicability-shape-invalid', 'The delivery stages must match the canonical contract.');
    return { permitted: false, blockers: reasons };
  }
  if (state.phases.some((phase, index) => {
    const stage = contract.stages[index];
    return phase.number !== stage.number || phase.required !== stage.required
      || phase.condition !== (stage.condition ?? null) || phase.approval !== (stage.approval ?? null);
  }) || state.applicabilityCorrections !== undefined
    && (!Array.isArray(state.applicabilityCorrections) || state.applicabilityCorrections.length)) {
    refuse('applicability-contract-invalid', 'The native stage contract or prior correction record is inconsistent.');
  }
  const reconcile = state.phases.find(p => p.id === 'reconcile');
  if (reconcile.status !== 'skipped' || reconcile.statusReason !== 'No existing implementation is in scope.' || !untouched(reconcile)) {
    refuse('applicability-reconcile-ineligible', 'Only reconciliation skipped by the initial existing-code classification can be restored.');
  }
  for (const phase of [...state.phases.slice(3), ...state.adjuncts, ...state.humanGates]) {
    const stage = contract.stages.find(p => p.id === phase.id);
    const conditionalBaseline = phase.status === 'not-supported' && stage?.required === 'provider-gated'
      || phase.status === 'skipped' && ['ui-design', 'fit-check'].includes(phase.id);
    if (!untouched(phase) || !(phase.status === 'pending' && !phase.completedAt || conditionalBaseline)) {
      refuse('applicability-downstream-started', `Correction is unavailable after ${phase.id} work or approval has begun.`);
    }
  }
  if (!['pending', 'running', 'completed'].includes(state.phases[1].status)
    || !['skipped', 'completed'].includes(state.phases[0].status)
    || !['intent', 'ui-design', 'plan'].includes(state.currentPhase)
    || !Array.isArray(state.runs) || !state.runs.length || state.runs.some(id => typeof id !== 'string' || !id)) {
    refuse('applicability-position-invalid', 'The run must still be at its initial pre-planning boundary.');
  }
  if (!state.approvals || Object.values(state.approvals).some(Boolean)) {
    refuse('applicability-approval-exists', 'An existing approval cannot be rewound by this correction.');
  }
  if (leases.some(lease => lease.status === 'active' && Date.parse(lease.expiresAt) > Date.now())) {
    refuse('applicability-task-leased', 'A task on this intent still has an active execution lease.');
  }
  return { permitted: reasons.length === 0, blockers: reasons };
}

export function assessUiApplicability(state, { blockers = [], leases = [] } = {}) {
  const reasons = [...blockers];
  const refuse = (code, message) => reasons.push({ code, message });
  if (!state || state.schema !== 'ewai.delivery-state/v1' || state.contract !== contract.schema || state.status !== 'in-progress' || state.mode !== 'normal') {
    refuse('applicability-run-ineligible', 'Correction requires an active, normal delivery run.');
    return { permitted: false, blockers: reasons };
  }
  if (!Array.isArray(state.phases) || JSON.stringify(state.phases.map(p => p?.id)) !== JSON.stringify(phaseIds)
    || !Array.isArray(state.adjuncts) || JSON.stringify(state.adjuncts.map(p => p?.id)) !== JSON.stringify(['ui-design', 'fit-check'])
    || !Array.isArray(state.humanGates) || JSON.stringify(state.humanGates.map(p => p?.id)) !== JSON.stringify(['manual-qa'])) {
    refuse('applicability-shape-invalid', 'The delivery stages must match the canonical contract.');
    return { permitted: false, blockers: reasons };
  }
  if (state.phases.some((phase, index) => {
    const stage = contract.stages[index];
    return phase.number !== stage.number || phase.required !== stage.required
      || phase.condition !== (stage.condition ?? null) || phase.approval !== (stage.approval ?? null);
  })) refuse('applicability-contract-invalid', 'The native stage contract is inconsistent.');
  const prior = state.applicabilityCorrections ?? [];
  if (!Array.isArray(prior) || prior.length > 1 || prior.some(ref => !ref || Object.keys(ref).sort().join(',') !== 'path,sha256'
    || typeof ref.path !== 'string' || !ref.path.includes(`/6.Build/${state.slug}/gates/applicability/`)
    || ref.path.includes('..') || !/^[a-f0-9]{64}$/.test(ref.sha256 ?? ''))) {
    refuse('applicability-audit-invalid', 'Only a verifiable earlier existing-code correction may precede UI correction.');
  }
  const ui = state.adjuncts.find(p => p.id === 'ui-design');
  if (ui.status !== 'skipped' || ui.statusReason !== 'No user-facing interface work is in scope.' || !untouched(ui)
    || typeof state.startedAt !== 'string' || !Number.isFinite(Date.parse(state.startedAt)) || ui.completedAt !== state.startedAt) {
    refuse('applicability-ui-ineligible', 'Only UI Design skipped by the initial interface classification can be restored.');
  }
  for (const phase of [...state.phases.slice(3), state.adjuncts.find(p => p.id === 'fit-check'), ...state.humanGates]) {
    const stage = contract.stages.find(p => p.id === phase.id);
    const baseline = phase.status === 'not-supported' && stage?.required === 'provider-gated'
      || phase.id === 'fit-check' && phase.status === 'skipped' && phase.statusReason === 'Not resuming a shelf-ready plan.';
    if (!untouched(phase) || !(phase.status === 'pending' && !phase.completedAt || baseline)) {
      refuse('applicability-downstream-started', `Correction is unavailable after ${phase.id} work or approval has begun.`);
    }
  }
  const initialBoundary = state.phases.slice(0, 3).find(phase => !['completed', 'skipped', 'not-supported'].includes(phase.status))?.id ?? 'plan';
  if (!['skipped', 'completed'].includes(state.phases[0].status)
    || !['pending', 'running', 'completed'].includes(state.phases[1].status)
    || !['pending', 'running', 'completed', 'skipped'].includes(state.phases[2].status)
    || !['intent', 'reconcile', 'plan'].includes(state.currentPhase) || state.currentPhase !== initialBoundary
    || !Array.isArray(state.runs) || !state.runs.length || state.runs.some(id => typeof id !== 'string' || !id)) {
    refuse('applicability-position-invalid', 'The run must still be at its initial pre-planning boundary.');
  }
  if (!state.approvals || Object.values(state.approvals).some(Boolean)) refuse('applicability-approval-exists', 'An existing approval cannot be rewound by this correction.');
  if (leases.some(lease => lease.status === 'active' && Date.parse(lease.expiresAt) > Date.now())) refuse('applicability-task-leased', 'A task on this intent still has an active execution lease.');
  return { permitted: reasons.length === 0, blockers: reasons };
}

function verifyPriorExistingCodeCorrection(paths, state) {
  for (const ref of state.applicabilityCorrections ?? []) {
    const expectedRoot = `${relative(paths.projectRoot, paths.gatesRoot).replaceAll('\\', '/')}/applicability/`;
    if (!ref.path.startsWith(expectedRoot) || !/^[a-f0-9-]{36}\.json$/.test(ref.path.slice(expectedRoot.length))) throw new Error('Invalid correction reference.');
    const path = resolve(paths.projectRoot, ref.path);
    safeIntentMutationPath(paths.projectRoot, path);
    const bytes = readFileSync(path), receipt = JSON.parse(bytes);
    if (sha256(bytes) !== ref.sha256 || receipt.schema !== 'ewai.existing-code-applicability-correction/v1'
      || receipt.slug !== state.slug || receipt.phase !== 'reconcile' || receipt.from !== 'skipped' || receipt.to !== 'pending'
      || receipt.id + '.json' !== ref.path.slice(expectedRoot.length)
      || JSON.stringify(receipt.runIds) !== JSON.stringify(state.runs) || !/^[a-f0-9]{64}$/.test(receipt.beforeStateDigest ?? '')
      || !Number.isFinite(Date.parse(receipt.correctedAt)) || !receipt.approvedBy?.trim() || !receipt.reason?.trim()
      || state.phases.find(p => p.id === 'reconcile').status === 'skipped') throw new Error('Earlier correction evidence is inconsistent.');
  }
}

// Both public previews and mutations use the same read-only canonical evidence checks.
function inspectApplicability(paths, state, ui = false) {
  const { projectRoot } = paths, slug = state.slug;
  let stateDigest = null;
  const blockers = [];
  let leases = [];
  const block = (code, message) => blockers.push({ code, message });
  try {
    const bytes = readFileSync(paths.statePath), raw = JSON.parse(bytes);
    stateDigest = sha256(bytes);
    if (JSON.stringify(raw) !== JSON.stringify(state)) {
      throw new Error('Legacy validation configuration requires its normal migration before correction.');
    }
    validateIntentStateCopies(paths.projectRoot, resolve(paths.projectRoot, state.intent.path), {
      status: state.intent.status, deliveryStatus: state.status, currentPhase: state.currentPhase,
      deliveryStatePath: relative(paths.projectRoot, paths.statePath).replaceAll('\\', '/')
    });
    assertCompletedEvidenceFresh(paths, state);
    const dbPath = safeIntentMutationPath(paths.projectRoot, runtimePaths(paths.projectRoot).databasePath);
    const database = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const item = database.prepare('SELECT * FROM work_items WHERE intent_id = ?').get(state.intent.id);
      const intent = database.prepare('SELECT * FROM intents WHERE id = ?').get(state.intent.id);
      if (!item || !intent || intent.slug !== slug || state.intent.slug !== slug
        || relative(paths.projectRoot, intent.path).replaceAll('\\', '/') !== state.intent.path || item.current_phase !== state.currentPhase || item.state !== state.status
        || item.intent_state !== state.intent.status || intent.status !== state.intent.status
        || intent.current_phase !== state.currentPhase || intent.delivery_status !== state.status) {
        throw new Error('SQLite and durable intent state disagree.');
      }
      const phases = database.prepare('SELECT * FROM pipeline_phases WHERE work_item_id = ?').all(item.id);
      const expected = [...state.phases, ...state.adjuncts, ...state.humanGates];
      if (phases.length !== expected.length || expected.some(phase => {
        const row = phases.find(p => p.phase_key === phase.id);
        return !row || row.status !== phase.status || row.started_at !== phase.startedAt
          || row.completed_at !== phase.completedAt || row.iteration_count !== (phase.iterations ?? 0)
          || row.artefact_path !== (phase.artefactPath ?? phase.evidencePath ?? '');
      })) throw new Error('SQLite phase projections disagree with the delivery record.');
      leases = isShared(projectRoot)
        ? listSharedTasks(projectRoot, { workItemId: state.intent.id, activeOnly: true })
        : database.prepare('SELECT status, expires_at AS expiresAt FROM execution_leases WHERE work_item_id = ?').all(item.id);
    } finally { database.close(); }
    const forbidden = ui ? [resolve(paths.gatesRoot, 'ui-design'), resolve(paths.gatesRoot, 'plan'),
      resolve(paths.deliveryRoot, 'ui-design.md'), resolve(paths.deliveryRoot, 'ui-design-assets')]
      : [resolve(paths.gatesRoot, 'reconcile/gate-ledger.json')];
    if (forbidden.some(path => existsSync(path))
      || existsSync(resolve(paths.gatesRoot, 'build/build-approval.json'))) {
      throw new Error('Existing phase evidence or Build approval must not be replaced.');
    }
    if (ui) verifyPriorExistingCodeCorrection(paths, state);
  } catch {
    // Return bounded diagnostics; do not expose filesystem paths, source or tokens.
    block('applicability-evidence-inconsistent', 'Current copies, projections, completed evidence or lease authority could not be verified.');
  }
  return { stateDigest, ...(ui ? assessUiApplicability : assessExistingCodeApplicability)(state, { blockers, leases }) };
}

export function inspectExistingCodeApplicability(paths, state) { return inspectApplicability(paths, state); }
export function inspectUiApplicability(paths, state) { return inspectApplicability(paths, state, true); }

