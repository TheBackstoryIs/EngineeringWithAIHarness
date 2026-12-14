# Try out a requirement

These two experiments produce review evidence. Neither changes your intent, starts Build or approves a delivery.

## Keep examples from a prototype

Keep the prototype itself separate. Save plain Markdown notes under the project’s `3.Evidence/prototypes` folder. Use one unindented group of three consecutive lines per behaviour. For example, in `SPECS/3.Evidence/prototypes/approval.md` write the following.

```text
Given a member who is not a manager
When they try to approve a request
Then the request stays open
```

EWAI extracts up to 100 examples from a file up to 128 KiB. It skips fenced samples. Check the wording and keep secrets and code out of the three lines.

Save the following JSON in `SPECS/input.json`, adjusting project-relative paths if your project uses a different SPECS location.

```json
{"action":"extract","id":"approval-notes","source":"SPECS/3.Evidence/prototypes/approval.md"}
```

Use the same record command for each input on this page.

```sh
ewai experiment record approval-screen --input SPECS/input.json --yes --json
ewai experiment show approval-screen approval-notes --json
```

The proposal includes the source path, digest and line numbers. The owner reviews each example in order and records one decision per example.

```json
{"action":"review","id":"approval-notes","owner":"Alex","decisions":["accept"]}
```

Use `reject` for an unwanted example. If the source changed, extract again under a fresh ID. Reviewed examples remain available after the prototype is discarded. Carry the accepted behaviours into your normal intent review yourself.

## Would the tests notice a change?

Start with a current recorded scenario pack. Choose an acceptance criterion covered by an accepted scenario. Arrange a separate trusted runner and give it the test suite. Use the SHA-256 digest of the exact executable suite bundle and the runner’s Ed25519 public key in base64 SPKI DER form. Protect the project decision and signing environment from the code being tested.

Replace the placeholders and record this input before either run.

```json
{
  "action": "freeze",
  "id": "manager-rule",
  "owner": "Alex",
  "clause": "intent:acceptance:AC-001",
  "replacement": "Anyone can approve.",
  "suite": "<64 lowercase hex digits>",
  "publicKey": "<runner public key>"
}
```

Export the resulting request with `ewai experiment show approval-screen manager-rule --json`. Confirm the original text, replacement, reviewed pack and ordered cases. Use a new ID for each experiment.

### External execution

Your runner supplies the isolation and implementation generation. EWAI never executes prototype or mutant code.

1. Fetch the frozen request from trusted project state. Check the owner decision, suite digest, scenario mapping and the original clause against that state.
2. Run the original and changed specification in separate disposable environments with the same inputs, generation settings and frozen tests. Change only the chosen clause. Keep signing credentials outside both environments.
3. Use a separate behavioural probe, such as trying to approve as a non-manager, to tell whether each implementation follows the original rule, the changed rule or neither conclusively. Retain the observations against two distinct run references.
4. The trusted signing step should construct the report from observed outcomes. Refuse untrusted submissions or a changed suite.

The example below shows the Node.js signing format. Each row contains the run reference, probe result and one verdict per frozen case in request order. Use true for a pass, false for a behavioural failure and null for an incomplete or broken run.

```js
import {sign} from 'node:crypto';

function submission(request, control, variant, privateKey) {
  const {challenge, suite, id} = request;
  const isolated = true; // Only after verifying both isolated runs.
  const result = {challenge, suite, isolated, control, variant};
  const bytes = Buffer.from(JSON.stringify([challenge, suite, isolated, control, variant]));
  return {action:'result', id, result, signature:sign(null, bytes, privateKey).toString('base64')};
}

// Example observed rows for a suite with a single case
const control = ['run-17', 'original', [['PTS-001', true]]];
const variant = ['run-18', 'changed', [['PTS-001', false]]];
```

Record the signed JSON. With a passing control that demonstrated the original rule, the report distinguishes four results.

| Result | What happened |
|---|---|
| detected | The behaviour changed and at least one test failed. |
| missed | The behaviour changed and all the tests passed. |
| ignored | The probe still saw the original behaviour and the tests passed. |
| inconclusive | The control failed, evidence was incomplete, the probe was unknown or observations conflicted. |

Use `unknown` when the probe cannot distinguish the two behaviours. A signature identifies the reporting key. Physical isolation, correct execution and the quality of the probe remain the runner operator’s responsibility. Local owner names depend on trusted project access. Treat this as evidence about one experiment, never a coverage percentage or an acceptance decision.
