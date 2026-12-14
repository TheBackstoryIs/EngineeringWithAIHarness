import { estimateContextTokens } from './runtime/context-assembly.mjs';

// Compact only after ordinary evidence selection, validation and manifest storage.
export function fastContext(pack) {
  const { status, reason, profile, digest, fidelity, authority, budget, activePersonas, delta } = pack;
  const ready = status === 'ready' && fidelity.status === 'pass' && fidelity.mandatoryRecall === 1;
  const mode = !ready ? 'blocked' : delta.predecessorDigest ? 'delta' : 'full';
  const modelContext = !ready ? null : mode === 'delta' ? pack.deltaContext : pack.modelContext;
  return {
    schema: 'ewai.fast-context/v1', mode, status: ready ? status : 'non-ready',
    reason: !ready && status === 'ready' ? 'fidelity-failed' : reason,
    profile, digest, fidelity, authority, budget, activePersonas, delta, modelContext,
    estimatedPayloadTokens: modelContext ? estimateContextTokens(modelContext).estimatedTokens : 0,
  };
}

export function fastStatus(state) {
  const { slug, status, currentPhase, blockedReason, humanGates, approvals, assurance, validation } = state;
  const pending = ({status}) => !['completed', 'skipped', 'not-supported'].includes(status);
  return {
    schema: 'ewai.fast-status/v1', slug, status, currentPhase, blockedReason,
    humanGates, approvals, assurance, validation,
    remaining: [...state.phases, ...state.adjuncts].filter(pending),
  };
}
