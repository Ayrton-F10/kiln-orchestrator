---
"@f10-io/kiln": minor
---

Publish the package as `@f10-io/kiln`. Install one exact version to run Kiln without the checkout:

```sh
npm install --global @f10-io/kiln@<version>
```

The package name, CLI install specifier, dashboard plugin names and template imports change from `@ai-hero/sandcastle`. The private supervision workspace becomes `@f10-io/kiln-supervision`. The dsh panel ships inside the package at `dist/dsh-panel`, so one release installs the CLI, the library and the DeepSeek Harness plugin.

The dsh installer now takes `--package <spec>` for a fixed release or `--checkout` for a local build. The launcher no longer installs or builds Kiln by itself, so a development checkout cannot replace the version you run.
