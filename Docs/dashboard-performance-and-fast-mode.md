# Get to the work sooner

The dashboard can show up to 100 titles from the local index while it checks the live board. These cards are labelled **updating**. Wait for the live cards before acting. A shared project goes directly to the live read. If a refresh fails, check the warning before relying on previously displayed results.

The board reads work, groups and activity together. A slow poll can finish before the next one starts. Configuration loads the coding tools and credential panels when you open it. Open the Mind Palace to load its documents.

## Before trying a 1.x build

The bundled design system targets 1.x. Organisation blueprints and design systems declaring 0.x remain incompatible with this runtime. Ask the pack owner to test a separate 1.x version before switching a project. Keep the existing pack for the 0.x installation. Changing a compatibility field alone does not verify a pack.

## Fast mode for an ongoing conversation

Use the local CLI in the project you’re working on. Replace `approval-screen` with your intent slug.

```sh
ewai delivery status approval-screen --fast --json
ewai context prepare intent --slug approval-screen --fast --json
```

Status keeps blockers, approval records, validation and remaining phases. Use the ordinary command for the full history. Status is informational and grants no permission to proceed.

The first context response includes the full selected text. Keep its `digest` with the context in the same conversation. On the next turn, pass that digest only if you still have the previous text.

```sh
ewai context prepare intent --slug approval-screen --fast --previous DIGEST --json
```

- **full** replaces the previous context. Use a fresh request without `--previous` after a handoff, loss of conversation history or a missing manifest.
- **delta** provides added and changed sections in `modelContext`. Apply them by section ID, remove `delta.removedSegments` and retain the unchanged sections. Use the current persona list. An empty delta means the selected text is unchanged. Save the new digest for next time.
- **blocked** provides no usable text. Resolve the reason first. A damaged or unknown digest produces an error.

Fast mode still assembles current sources and checks mandatory evidence. The token estimate covers the returned context text only. The JSON envelope, other prompts and provider billing are separate. Fast mode does not change Build approval, automated verification or Manual QA.

## The Institute

Watch the roof for snow. **Pause motion** freezes it with the scene. The Institute starts paused when your system requests reduced motion.

## Working from the dashboard

Choose **Workshop** in the project header to start with Fast responses. Opening Workshop from the sidebar alone leaves the default alone. Full and Fast affect context preparation and delivery status. Override them with `--full` or `--fast` on those commands, or pass `fast: false` or `fast: true` through MCP. Individual cards can override the project preference.

Each new card creates an ordinary intent in the workshop domain. Drag cards up, down or across. Focus the six dots and press an arrow key to reorder, or activate them to choose a destination. The board and saved notes live in the current local project under `.ewai-pipeline/working-modes.json`. Avoid sensitive information in prompts or responses. Each saved response can contribute to a later request.

### Try a change

Choose a trusted local project and the checkout you want the agent to edit. Install and sign into Codex or Claude Code. Start a fresh dashboard process with one of the following commands. An already running dashboard retains its startup environment.

```sh
EWAI_WORKSHOP_AGENT=codex ewai dashboard
EWAI_WORKSHOP_AGENT=claude ewai dashboard
```

Choose **Try in Fast** and describe the change. Each explicit run sends the request, intent title, notes and selected previous result to that provider. It may use credits and edit files directly in this project. Keep a recoverable baseline and check the changes. An error or timeout can leave partial edits. Selecting an older response changes the context of the next request, leaving files as they are. The dashboard shows the agent’s response. Use your project’s normal preview to try the implementation.

You can run an experiment before accepting the idea. Moving a card never runs an agent. Choose Accepted and **Move to Full** to retain the intent and save the selected iteration, notes, kept examples and questions in its Workshop evidence folder as `handoff.json`. Formal delivery follows the usual approval process. Shared projects and intents already in formal delivery cannot run experiments here.

### Performance

Open Performance to see waiting and accepted changes. Record effort in minutes, tokens and minor currency units. Unknown values stay visible. Cost per accepted change requires complete records in one currency. The status comparison estimates response tokens for one delivery in Full and Fast. It does not measure provider billing.

## Workshop examples in the CLI

Try a small idea with sample data. From a **local** EWAI project, run `ewai workshop session travel`. The first line gives you a disposable scratch folder. Anything you leave there is deleted when the session ends normally. Use synthetic data only. Supply one JSON object per line, or ask your coding assistant to do that for you. Never paste credentials. The assistant can translate “keep this”, “try another”, “park that” and “wrap up” into these operations.

```jsonl
{"action":"start","question":"What should a manager see after a policy changes?"}
{"action":"try","given":"Jo signed revision two","when":"Revision three needs a new signature","then":"Replace the old signature"}
{"action":"reject","reason":"We need to preserve the audit trail."}
{"action":"try","given":"Jo signed revision two","when":"Revision three needs a new signature","then":"Keep the old record and show a pending signature","sample":{"required":true},"rule":{"field":"required","equals":true,"yes":"pending","no":"current"},"expected":"pending"}
{"action":"keep","reason":"The manager can see what happened and what is outstanding."}
{"action":"question","text":"Do typo fixes require a new signature?","owner":"Policy owner"}
{"action":"wrap"}
```

You get a revision and the latest decision after each step. A rule compares a named sample field to one value and picks one of two answers. The result checks only the sample rule. A prose example stays **proposed**. A failure blocks keeping that attempt. Park or reject it with a reason before trying a correction. The scratch folder is for your own experiments. EWAI never executes code in it. Use a disposable environment for any code you run yourself.

Exit with EOF. Run `ewai workshop show travel` to see the history or `ewai workshop replay travel --attempt 2` to check the second example again. To resume an open session, start the session command again and send `{"action":"show"}`. If another facilitator has changed it, reload before deciding. Wrapping freezes the record. Start another ID for the next round.

The session and wrapped notes live under `3.Evidence/prototypes/workshops/travel` in the configured SPECS directory. The notes use the prototype example format. Only kept examples appear as separate Given, When and Then lines. Review these and the open questions before creating a draft. Save the following in a project-relative file such as `decision.json`, replacing REVISION with the digest from the reviewed wrap.

```json
{"action":"promote","revision":"REVISION","domain":"platform","slug":"policy-history","confirm":true}
```

Run `ewai workshop record travel --input decision.json --yes`. The draft includes the behaviours, unresolved questions and evidence link. The sample rules and scratch files stay out of the implementation. This action grants no Build approval, independent verification or Manual QA. You can also wrap without creating any delivery work.

## Faster repeated reads

Start `ewai fast session` once in your project. Send one JSON request per line and end with EOF. The process has no listening port. It reads current project state on every call, writes normal context manifests and uses local ranking only. Each line returns a value and elapsed milliseconds, or an error. A failed request does not approve anything or stop the session.

```jsonl
{"op":"status","slug":"approval-screen"}
{"op":"context","profile":"intent","slug":"approval-screen","focus":"payments"}
```

Use `previousDigest` only while retaining the exact earlier context. The MCP tools `ewai_context_prepare` and `ewai_delivery_status` now accept `fast: true` as well. Existing MCP ranking settings still apply. Fast context matches focus words against file names directly under `4.Constraints/standards`. It adds up to three optional matches within budget. Long documents are excerpted. Always consult the full binding standards for the change. Missing mandatory context still blocks.

A local dashboard worker recalculates changed cards while the server can handle other requests. Local drafts and settled deliveries can reuse their stored display projection for up to 30 seconds. The board reads current rows, watches for file changes and checks intent and delivery inputs. Shared projects and unsupported watchers use full reads. Open an item to fetch current execution details. Reused settled cards can omit execution details. All actions still require live checks.

## Measure the cost of an accepted change

Record measured usage with `ewai learn record approval-screen --input usage.json --yes`. Use a unique ID per observation. The same ID and values are safe to submit again.

```json
{"action":"effort","id":"review-one","inputTokens":8000,"outputTokens":1200,"costMinor":85,"currency":"GBP","reviewMinutes":8,"reworkMinutes":3}
```

Use actual provider usage and cost. EWAI does not infer billing from context size. Supply zero for known zero usage. If an observation omits a measure, its total stays unknown. Run `ewai learn capacity --json` to see token totals, cost, review time, rework and elapsed time per delivery. Only the accepted list has a recorded Manual QA decision. The waiting list shows what still needs review.
