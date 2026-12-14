import {createPublicKey} from 'node:crypto';
import {preparePersonaTestScenarioBrief,readPersonaTestScenarioWorkspace} from './test-scenarios.mjs';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import YAML from 'yaml';
import {deliveryPaths} from './delivery-documents.mjs';
import {fail, identifier, localPath, readBytes, readJson, requestHash} from './runtime/project-operation-files.mjs';

// Approval survives ordinary lifecycle writes. Substantive intent and the task
// graph remain part of the decision, including what each task may change.
export function buildScope(paths, state, approval) {
  const intent = resolve(paths.projectRoot, localPath(state.intent.path));
  const text = readBytes(paths.projectRoot, intent, 2*1024*1024).toString('utf8');
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(\r?\n[\s\S]*)$/);
  if (!match) fail('invalid-build-intent');
  const metadata = YAML.parse(match[1]);
  for (const field of ['status','delivery_status','current_phase','delivery_state_path','updated_at'])
    delete metadata[field];
  const graph = resolve(paths.deliveryRoot,'task-graph.json');
  return requestHash({
    slug: state.slug, intent: state.intent.path, metadata, body: match[2],
    graph: existsSync(graph) ? readJson(paths.projectRoot, graph) : null,
    acceptance: approval.acceptance, scope: approval.scope, approvedBy: approval.approvedBy, approvedAt: approval.approvedAt
  });
}

export function assertBuildScope(root, slug, suppliedState, suppliedApproval) {
  const paths = deliveryPaths(root,slug);
  const state = suppliedState ?? readJson(paths.projectRoot,paths.statePath);
  const decision = state.approvals?.build;
  const file = resolve(paths.gatesRoot,'build/build-approval.json');
  const approval = suppliedApproval ?? (existsSync(file) ? readJson(paths.projectRoot,file) : null);
  // Pre-binding approvals keep their existing checks.
  if (decision?.acceptance || approval?.acceptance) {
    if (!decision?.scopeDigest || requestHash(decision?.acceptance ?? null)!==requestHash(approval?.acceptance ?? null))
      fail('build-scope-changed');
    assertFrozenAcceptance(root,slug,decision.acceptance);
  }
  if (decision?.scopeDigest === undefined && approval?.scopeDigest === undefined) return;
  if (!decision?.scopeDigest || decision.scopeDigest !== approval?.scopeDigest
    || approval.slug !== slug || approval.decision !== 'approved' || approval.schema !== 'ewai.build-approval/v1'
    || approval.approvedBy !== decision.approvedBy || approval.approvedAt !== decision.approvedAt
    || approval.scope !== decision.scope || decision.scopeDigest !== buildScope(paths,state,approval))
    fail('build-scope-changed');
}

// The caller supplies policy and outcomes from its trusted CI control plane.
// A local invocation has no authority to change repository protection.
const revision = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
export function verifyMergeCandidate({candidate,required,results}) {
  if (typeof candidate !== 'string' || !revision.test(candidate) || /^0+$/.test(candidate)
    || !Array.isArray(required) || !required.length || required.length > 100
    || new Set(required).size !== required.length || !Array.isArray(results) || results.length > 100)
    fail('invalid-merge-policy');
  required.forEach(identifier);
  const observed = new Map();
  for (const entry of results) {
    if (typeof entry !== 'string' || entry.length > 200) fail('invalid-merge-result');
    const [name,sha,outcome,...extra] = entry.split(':');
    if (extra.length || !required.includes(name) || !revision.test(sha) || !outcome)
      fail('invalid-merge-result');
    const status = observed.has(name) ? 'duplicate'
      : sha !== candidate ? 'stale' : outcome === 'success' ? 'passed' : 'unsuccessful';
    observed.set(name,status);
  }
  const checks = required.map(name => ({name,status:observed.get(name) ?? 'missing'}));
  return {schema:'ewai.merge-verification/v1',candidate,checks,
    passed:checks.every(check=>check.status==='passed'),
    notice:'Advisory unless required by repository protection with trusted CI inputs.'};
}

export function verifier(key) {
  if (typeof key !== 'string' || key.length !== 60) fail('invalid-acceptance-key');
  const publicKey=createPublicKey({key:Buffer.from(key,'base64'),format:'der',type:'spki'});
  if (publicKey.asymmetricKeyType!=='ed25519' ||
      publicKey.export({format:'der',type:'spki'}).toString('base64')!==key) fail('invalid-acceptance-key');
  return publicKey;
}

export function freezeAcceptance(root,slug,key) {
  verifier(key);
  const pack=readPersonaTestScenarioWorkspace(root,slug);
  if (pack.status!=='recorded') fail('acceptance-scenarios-'+pack.status);
  // The planning brief bounds each enumerated section at 100 entries.
  // Check the unabridged source before treating it as a completion contract.
  const intent=pack.sources.find(s=>s.kind==='intent-acceptance');
  if (!intent) fail('acceptance-uncovered-criteria');
  const lines=readBytes(root,resolve(root,localPath(intent.path)),2*1024*1024)
    .toString('utf8').split(/\r?\n/);
  const sections=lines.flatMap((line,i)=>line.trim().toLowerCase()==='## acceptance criteria'?[i]:[]);
  if (sections.length!==1) fail('acceptance-criteria-section');
  let count=0;
  for (const line of lines.slice(sections[0]+1)) {
    if (/^##\s+/.test(line)) break;
    if (/^(?:[-*]|\d+[.)])\s+/.test(line.trim()) && ++count>100) fail('acceptance-criteria-limit');
  }
  const accepted=pack.scenarios.filter(s=>s.status==='accepted');
  const criteria=preparePersonaTestScenarioBrief(root,slug).authoritativeSources
    .filter(s=>s.kind==='intent-acceptance').map(({id})=>({
      id,scenarios:accepted.filter(s=>s.sourceRefs.includes(id)).map(s=>s.id)
    }));
  if (!criteria.length || criteria.length!==count || new Set(criteria.map(c=>c.id)).size!==criteria.length ||
      criteria.some(c=>!c.scenarios.length)) fail('acceptance-uncovered-criteria');
  return {key,digest:pack.digest,criteria,scenarios:accepted.map(s=>s.id)};
}

export function assertFrozenAcceptance(root,slug,frozen) {
  if (requestHash(frozen)!==requestHash(freezeAcceptance(root,slug,frozen.key)))
    fail('acceptance-scenarios-changed');
}
