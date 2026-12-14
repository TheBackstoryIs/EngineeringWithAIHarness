# Review work and replay a repair

## Who is waiting?

Run `ewai learn capacity --json` to see deliveries waiting for Manual QA, longest wait first, alongside accepted changes. Add `--owner Alex` to filter by assigned owner. The person who accepts a change can be different. Missing assignments display as null. The unavailable list identifies records that need attention.

Use one JSON object per submission. Save each example in a project-relative file such as `SPECS/entry.json` and run the following command for each one, replacing sales-report with your intent slug.

```sh
ewai learn record sales-report --input SPECS/entry.json --yes --json
```

Assign the review to Alex.

```json
{"action":"assign","owner":"Alex"}
```

Record one piece of work, here eight minutes reviewing and twelve minutes of rework at a combined cost of £4.50.

```json
{"action":"effort","id":"first-review","reviewMinutes":8,"reworkMinutes":12,"costMinor":450,"currency":"GBP"}
```

Use a unique lowercase ID for each piece of work. Retry with the same ID and values to avoid counting it twice. A conflicting entry is refused. Use whole minutes and integer minor currency units, with one three-letter currency per delivery. Supply zero for a known zero. If any entry omits a measure its total stays unknown. Figures are entered locally and depend on what you record. They are not an invoice.

The clock starts at delivery start. Waiting starts when Manual QA opens. Both stop at recorded human approval. Times are in milliseconds. Accepted rows show cost per change. Assignments and effort records never grant approval.

## What caught the problem?

Use an existing [assurance check](engineering-assurance.md) configured by the project operator. Include all relevant inputs and the test itself in its scope. Keep executable paths and configuration under trusted control. A lesson cannot supply a command.

1. Run `ewai assurance run sales-report report --yes`. If the check exits with a failure, save a lesson before the next attempt. Use the same record command above with this input.

```json
{"action":"propose","id":"old-version","check":"report","lesson":"Exclude confirmations for older versions from the current report.","owner":"Alex"}
```

2. Repair the problem and run the same check again in the same phase. Inspect the proposal with `ewai learn show sales-report old-version --json`. Compare the failure and the repair. A named reviewer can adopt the lesson using the following record. Use `reject` instead to decline it.

```json
{"action":"adopt","id":"old-version","reviewer":"Taylor"}
```

3. Replay the adopted check in the same phase of a compatible active delivery.

```sh
ewai learn replay sales-report old-version --target quarterly-report --yes --json
```

Replay executes the target’s configured check and updates its normal assurance evidence. It requires the original runner and definition. A failure exits unsuccessfully. A different definition calls for a fresh review. The local records preserve input and output hashes and the named decision. They do not establish independent identity or prove what caused the repair. Review the actual test and change before adopting the lesson. No standard or skill is rewritten.
