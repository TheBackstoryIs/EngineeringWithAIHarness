# Check a whole capability

Publishing a policy and sending the email can both work while the report still counts an old confirmation. Add an example for that interaction before you approve Build. A separate verifier can then demonstrate what happened to the report.

## Agree the examples

Use the recorded test scenarios for your intent. Review the expected results with the owner. Use one Acceptance criteria section with up to 100 numbered or bulleted entries. Split larger capabilities before approval. Every listed acceptance criterion needs at least one accepted scenario. Every accepted scenario must pass, including additional checks outside those links. Check that the examples really exercise the interaction. EWAI can check the links and results but cannot decide whether the examples express what you meant.

For this opt-in check, choose a separate verifier. Have them supply their Ed25519 public key as base64 SPKI DER. Keep the private key in the verifier’s protected environment, inaccessible to the implementation agent and to code under test. Confirm the key with its owner. Supply only the public key to EWAI.

```sh
ewai delivery approve-build policy-revision --yes --approved-by "$OWNER" --acceptance-key "$PUBLIC_KEY"
ewai acceptance request policy-revision --json
```

This freezes the pack and key in the existing Build decision. Resolve gaps before starting Build. A changed pack requires a fresh review and a new pre-Build decision. Existing projects can continue without opting in.

## Verify independently

Give the verifier the request and reviewed pack through your trusted review channel. Save the request outside the repositories. Keep results in SPECS. The snapshot covers configured repositories, including unignored files and the Git branch and commit. It excludes project SPECS and runtime storage. The normal repository inventory limits apply. A different branch or an extra untracked file can require a new run.

The verifier must independently check the approved decision, scenario digest and candidate. Run the request command against the same trusted project state and identical checkout, compare the entire request, run each frozen example in isolation and check the request again. Never sign an unchecked request or a result supplied by the implementer. A trusted signing job should read outcomes from the verifier, with a reference to the supporting run for each example.

The following Node.js fragment illustrates the signing format. The verifier supplies the checked request, a map of observed results and its signing key. Each row contains the scenario ID in request order, a boolean and a short evidence reference. Use a fresh request for every submission, including retries.

```js
import {sign} from 'node:crypto';

function signedReport(request, observed, privateKey) {
  const {challenge, scenarios} = request;
  const results = scenarios.map(id => {
    const {passed, evidence} = observed.get(id);
    return [id, passed, evidence];
  });
  const bytes = Buffer.from(JSON.stringify([challenge, results]));
  return {challenge, results, signature: sign(null, bytes, privateKey).toString('base64')};
}
```

Return the report as JSON. Keep secrets and personal data out of evidence references.

```sh
ewai acceptance record policy-revision --input SPECS/proof.json --yes --json
ewai acceptance status policy-revision --json
```

A failed scenario counts as a recorded result. Inspect `complete` and each criterion in the response. The command’s exit code alone cannot tell you whether the capability passed. A fresh submission supersedes the previous one. Missing, failed, invalid or stale evidence blocks Delivery and owner sign-off. If code changes while you wait for Manual QA, request and record a fresh check. Only the owner can accept the work.

The signature authenticates the verifier’s report. It cannot establish who controlled the key or whether the verifier actually exercised the examples. Protect the project records, approved key and runtime from replacement or rollback. Local checks depend on trusted local state. Use protected CI for merge decisions.
