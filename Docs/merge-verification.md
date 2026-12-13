# Checking the candidate before merge

A change can pass its own tests and still break when combined with the target branch. Ask your CI service to run the required jobs on the exact candidate it plans to merge. Give the decision job the revision it expects and each job’s tested revision and conclusion.

```sh
ewai verify-merge --candidate "$CANDIDATE" \
  --require unit --require integration \
  --result "unit:$UNIT_REVISION:$UNIT_RESULT" \
  --result "integration:$INTEGRATION_REVISION:$INTEGRATION_RESULT" --json
```

Use full lowercase Git IDs, lower-case kebab-case job names and the value `success` for a passing job. Missing, repeated, unsuccessful and stale results return a nonzero exit code. Invalid inputs also stop the check. Rerun the affected jobs on the actual candidate and check the output again.

## Where the trust comes from

The verifier compares the supplied values. It cannot authenticate them or change repository settings. Use a protected workflow or an independently managed CI policy to choose the jobs, the candidate and the pinned verifier. Read outcomes from CI itself. Never let a proposed change supply its own policy, credentials, result file or decision script. An optional workflow or a local run is advisory. Require the decision job in repository rules and ensure a new candidate requires a new result.

## GitHub Actions example

This is a template for an independently controlled required workflow. Use a clean, disposable runner for each job. Keep the decision job separate from the candidate checkout and its caches. The example assumes a Node project with a lockfile and a test script. Protect the test definition and suite as well. A passing script alone cannot tell you whether the right tests ran.

```yaml
name: Verify integration
on: [pull_request, merge_group]
permissions:
  contents: read
jobs:
  tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
        with:
          ref: ${{ github.sha }}
          persist-credentials: false
      - uses: actions/setup-node@v6
        with:
          node-version: 24
          package-manager-cache: false
      - run: test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
      - run: npm ci && npm test
  decision:
    needs: [tests]
    if: always()
    runs-on: ubuntu-latest
    permissions: {}
    steps:
      - uses: actions/setup-node@v6
        with:
          node-version: 24
          package-manager-cache: false
      - run: npm install --global @thebackstoryis/engineering-with-ai@0.5.0-beta.2
      - name: Require successful tests from this workflow run
        env:
          RESULT: ${{ needs.tests.result }}
        run: |
          ewai verify-merge --candidate "$GITHUB_SHA" --require tests \
            --result "tests:$GITHUB_SHA:$RESULT" --json
```

Both jobs use the immutable event SHA in the same workflow run. The test job explicitly checks out and compares that revision before executing tests. If you reuse results from another run, supply the revision recorded by that run. Never relabel an earlier result with today’s SHA. Use merge groups or an up-to-date branch requirement so a newer base cannot reuse an older green result.

## When a teammate takes over

End the previous task lease with the handoff outcome. The new worker acquires a fresh lease for the existing task. Keep working files in the agreed repository and transfer commits using your normal Git process. EWAI does not copy uncommitted files to another machine.

New Build approvals bind the intent and task graph. A changed scope stops Build entry, task acquisition, guarded project changes or Build completion. Release active leases before replacing an approval. Restore the approved material or return the changed work to the owner for review and a new approval. Older approvals retain their original checks. Direct edits outside EWAI still need project controls. The host configuration tests exercise the generated MCP connections. They provide no live model certification.
