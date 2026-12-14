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
