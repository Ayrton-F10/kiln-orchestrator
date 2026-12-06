---
"@ai-hero/sandcastle": minor
---

Add a `RunObserver` extension seam. A run now accepts observers that receive `onWorkspaceCreated`, `onIterationStarted` and `onIterationCompleted` events, can supply the per-iteration diff through `captureDiff`, and receive it through `onRunDiff`. Observers attach through the new `observers` option or `extensions.observers`, and a throwing observer never fails the run. `runDiff` and its jj command runner move under the Kiln observability module, so core types no longer depend on jj.
