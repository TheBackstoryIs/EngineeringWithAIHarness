# Engineering With AI guides

Use these guides to get EWAI running, describe the work you want to do and take it through delivery. You don't need to read the whole library before starting.

Conversation is the normal way to work with EWAI. Describe what you need in your AI host; the skills help it choose the workflow, ask for missing information, and run the supporting commands. Command examples are available when you want direct control, but you don't have to learn them first. Your choices and approvals still guide the work.

For feature delivery, **`ewai-deliver` coordinates the full fourteen-stage workflow**, bringing in specialist skills as needed and resuming from the project's recorded state. You don't need to run each stage yourself. See the [delivery guide](developer-delivery-guide.md) for the stages and the decisions you'll be asked to make.

If you want EWAI to act on an approved, exact pool of registered intents, read [governed autonomous intent delivery](autonomous-intent-delivery.md). It starts off, needs a named and bounded grant, and leaves human Build approval and Manual QA separate.

See [how to set up delivery checks](engineering-assurance.md).

See [how to verify a merge candidate](merge-verification.md).

See [how to verify a capability](capability-acceptance.md).

See [how to track review time and replay a fix](verified-learning-and-capacity.md).

See [how to review prototype examples and test a changed requirement](experimental-discovery-and-mutation.md).

See [Dashboard performance and fast mode](dashboard-performance-and-fast-mode.md).

Read [what's new in version 1.0.0](releases/1.0.0.md), [version 1.0.0-beta.2](releases/1.0.0-beta.2.md), [the unpublished 1.0.0-beta.1 notes](releases/1.0.0-beta.1.md), [version 0.5.0-beta.5](releases/0.5.0-beta.5.md), [version 0.5.0-beta.4](releases/0.5.0-beta.4.md), [version 0.5.0-beta.3](releases/0.5.0-beta.3.md), [version 0.5.0-beta.2](releases/0.5.0-beta.2.md), [version 0.5.0-beta.1](releases/0.5.0-beta.1.md), [version 0.4.0](releases/0.4.0.md), [version 0.3.9](releases/0.3.9.md), the [0.3.8 release notes](releases/0.3.8.md), the [0.3.7 release notes](releases/0.3.7.md), the [0.3.6 release notes](releases/0.3.6.md), the [0.3.5 release notes](releases/0.3.5.md), the [0.3.5 beta release notes](releases/0.3.5-beta.1.md), the [stable 0.3.4 release notes](releases/0.3.4.md), or the [earlier Jev and OpenAI Decisions beta notes](releases/0.3.4-beta.6.md).

## New to EWAI?

1. [Install EWAI](operations/installation-updating-and-entitlements.md) and open it in your project folder.
2. For existing code, follow [existing-project onboarding](existing-project-onboarding-guide.md). EWAI will offer Archaeology to reconstruct missing documentation; you can decline it.
3. For a new project, follow [your first session](tutorials/first-session.md), then [your first delivery](tutorials/first-delivery.md).
4. Read [how the fourteen stages fit together](explanation/delivery-workflow.md) when you want to understand the process. [Core concepts](explanation/core-concepts.md) explains the terms as you need them.

The [Product Owner guide](product-owner-guide.md) covers deeper discovery and optional shared guidance. Bring the problem, examples and people who can help—not a finished technical specification.

If you have a persona licence, [set it up before the analysis](operations/premium-personas-setup.md) you want it to support. Premium personas are optional.

## What are you here to do?

| Your task | Start here |
| --- | --- |
| Describe a feature or improve an existing idea | [Use Intent Studio](guided-intent-workspace-guide.md) |
| Decide what to tackle next | [Use the Companion](context-aware-delivery-companion-user-guide.md) |
| Coordinate developers on separate local machines | [Shared project coordination](shared-project-coordination.md) |
| Implement an agreed change | [Developer delivery guide](developer-delivery-guide.md) |
| Let an assistant update a project on another machine | [Remote project changes and checks](remote-project-operations.md) |
| Check that the result works for people | [Manual QA and acceptance](quality/manual-qa-and-acceptance.md) |

If you're contributing without an engineering background, use the [non-technical team guide](adoption/non-technical-team-guide.md). For examples of the wider workflow, see [worked examples](examples/worked-examples.md).

To try the beta communication guidance, read [concise answers and guided decisions](context-management-and-token-efficiency.md#concise-answers-and-guided-decisions), including examples and installation instructions.

## Make the dashboard work for you

[Choose which views you need](operations/dashboard-configuration.md). Portfolio, Team Hub, policy tools and the other advanced views are optional and start hidden. Showing a view doesn't configure the service behind it; hiding one doesn't remove checks your project requires.

Try the optional [Jev decision-assistance beta](operations/jev-beta-experiment.md) to rank bounded options, compare LLM recommendations and recommend available personas. Start with shadow mode; overall coding savings remain unmeasured.

## Something isn't working?

Start with [troubleshooting and recovery](operations/troubleshooting-and-recovery.md). For a problem that needs support, [prepare a private error report](error-reporting-guide.md) and review it before sharing.

## Find a specialist guide

The [complete guide catalogue](guide-catalogue.md) separates everyday use, engineering, team administration and EWAI maintenance. It includes the command reference, pack authoring, policy setup, integrations and verification notes. Choose what fits your task; the catalogue isn't a checklist.

## A few boundaries worth knowing

- **SPECS keeps the project's agreed knowledge.** Runtime indexes can be rebuilt; don't use a database edit to change an intent or approval.
- **Personas help you think.** Their suggestions aren't evidence from real users or permission to build.
- **Review and approval are separate.** Tests and a promising prototype don't replace Build approval or human acceptance.
- **An installed pack isn't automatically suitable.** Review shared guidance before adopting it. Executable adapters need explicit registration and run with your operating-system permissions; they aren't OS-sandboxed.

If you're changing EWAI itself, start in the [maintainer section](guide-catalogue.md#maintaining-ewai), not the application delivery instructions.

OpenAI Decisions joins the shared bounded engine in `0.3.4-beta.3`. New settings default off with Automatic provider preference; historical Jev policies retain their vendor consent. Private CLI/dashboard OpenAI key setup, independent text consent, typed conversion and provider-aware costs are described in the [OpenAI Decisions beta guide](operations/openai-decisions-beta.md). Live OpenAI access and completed-task savings remain unmeasured.
