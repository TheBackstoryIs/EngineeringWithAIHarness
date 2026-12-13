# Which checks can I still rely on?

Open the work item and look under Delivery checks. Expand any result to see where it came from and why it still applies or needs attention. These are local checks for the current phase. You can also run `ewai assurance status sales-report --json`.

## Set up a check

Before beginning a delivery, add an assurance section to your project's SPECS/pipeline.yaml. Use a configured repository name and the absolute path to a trusted executable on your machine. For example, a small reporting project could use this configuration.

```yaml
assurance:
  checks:
    report:
      repository: application
      executable: /usr/bin/node
      args: [--test, tests/report.test.mjs]
      phases: [build]
      inputs: [src/report, src/shared, tests/report.test.mjs, package-lock.json]
      timeout_ms: 30000
      max_output_bytes: 65536
```

Only list inputs if you can account for every dependency, including fixtures, shared code and test configuration. Changing an undeclared file leaves this result current. Omit inputs to include tracked and unignored untracked Git files in the repository outside the project specifications and runtime. Keep external services and ignored dependencies stable. EWAI also checks the intent, constraints, planning records and runner identity. Missing files, links or excessive scope prevent verification. The limits are 20,000 entries, 4 MiB per file and 64 MiB in total.

## Run and recover

Review the executable, arguments and project code first. The command runs with your local permissions in the configured repository, with a fixed C locale, CI mode and no shell or sandbox. The command search path includes the executable’s directory and system tools. During the running phase, use `ewai assurance run sales-report report --yes`. The runner allows up to 60 seconds and 1 MiB of output. It records a digest of the output, the result and input fingerprints under the delivery's evidence/assurance folder. It replaces the previous result when a retry starts.

If a check fails, fix the problem and rerun it. If the scope changes while a check runs, inspect the inputs and retry. Restore a changed check definition or begin a new reviewed delivery. A local pass verifies the recorded inputs on this machine. Anyone able to rewrite local state can rewrite local evidence. Independent merge verification, Build approval, Manual QA and remote project checks remain separate.

Deliveries started before this feature keep their existing rules. A gap in the historical record stays visible. Projects without configured local checks can continue as usual.
