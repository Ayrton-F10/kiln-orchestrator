# Install Kiln in DeepSeek Harness

## Install a fixed release

The dsh Web profile can use a published Kiln release. Pick one exact version and install it. Local changes to the Kiln checkout do not change that profile copy.

```sh
cd /path/to/kiln
mise exec node@24.22.3 -- npx tsx scripts/install-kiln-in-dsh.ts /path/to/deepseek-harness --package @f10-io/kiln-orchestrator@<version>
```

The installer downloads the release, adds the dashboard plugin and its native panel to `${DSH_HOME:-$HOME/.dsh}/profiles/web`, and creates a private bridge token file. The `@f10-io/kiln-orchestrator` package brings the upstream `@ai-hero/sandcastle` dependency with it. The profile keeps the package archives in `${DSH_HOME:-$HOME/.dsh}/cache/kiln`.

To update, run the same command with the new version. Do not use `latest`: an exact version keeps the profile stable.

## Install the checkout for development

Use the checkout mode only when you work on Kiln itself. It builds the checkout, then installs that build.

```sh
cd /path/to/kiln
mise exec node@24.22.3 -- npx tsx scripts/install-kiln-in-dsh.ts /path/to/deepseek-harness --checkout
```

The checkout build replaces the fixed release in the profile. Run the fixed-release install again when you finish the development work.

Use a built DeepSeek Harness checkout with Node 24.22.3 or later in the 24.x line, or Node 26.13.1 or newer. The installer uses the checkout's `apps/cli/lib/bin.js` and needs `npm`, `pnpm` and `tar` on `PATH`. Install the Kiln development dependencies with `npm ci` if needed.

## Build and launch together

From the Kiln checkout, run the [launcher](../dhs-kiln.sh) with your DeepSeek Harness checkout and the project you want Kiln to manage.

```sh
mise exec node@24.22.3 -- ./dhs-kiln.sh /path/to/deepseek-harness /path/to/your/project
```

The launcher runs `pnpm install` and `pnpm run build` when it detects a missing or incomplete Harness build. It starts the installed Kiln from the Web profile and `pnpm dsh web`, then copies the ready `/kiln/` URL to your clipboard. It prints the URL even if the clipboard is unavailable. Sign in using the dsh Web URL, then select **Kiln** in the sidebar. The copied URL opens the full dashboard. Press Ctrl+C to stop both processes.

The launcher does not install or build Kiln. If the profile has no Kiln, it prints the install command and exits. This keeps a development checkout from changing the version you run.

The Harness checkout defaults to `~/projects/deepseek-harness`, and the project defaults to the current directory. The launcher uses the installed Kiln version and its configured port.

To start the checkout build instead, set `KILN_DEV=1`:

```sh
KILN_DEV=1 mise exec node@24.22.3 -- ./dhs-kiln.sh /path/to/deepseek-harness /path/to/your/project
```

The checkout must have a current `dist/` build. The dsh profile must also contain the Kiln plugin and panel. Run the checkout install first when either is missing.

## Open Kiln in dsh

Start Kiln from the project you want it to manage. Use the port in your Web profile's Kiln entry.

```sh
export KILN_DSH_TOKEN_FILE="$HOME/.config/kiln/dsh-token"
cd /path/to/your/project
node "${DSH_HOME:-$HOME/.dsh}/profiles/web/node_modules/@f10-io/kiln-orchestrator/dist/main.js" dashboard --port 4747
```

You can also use the installed `kiln` command when it points at the same fixed release:

```sh
kiln dashboard --port 4747
```

In another terminal, launch the built Web app from your DeepSeek Harness checkout.

```sh
cd /path/to/deepseek-harness
export KILN_DSH_TOKEN_FILE="$HOME/.config/kiln/dsh-token"
mise exec node@24.22.3 -- node apps/cli/lib/bin.js web
```

Sign in with the printed Web URL and select **Kiln** in the sidebar. Choose a project, describe the task, and launch an orchestration. The panel shows live phases and lets you abort an active orchestration or rerun an eligible failed phase. Select a chat session to return to it. Use **Open full dashboard** for diffs, reports, and settings. Keep Kiln running while you use the dashboard. After an update, restart both processes to load the new build.

If you set `KILN_DSH_TOKEN_FILE` during installation, use the same file in both launch terminals. If you set `DSH_HOME` during installation, use the same home when launching dsh.

If the local CLI can install the package but its Web app is missing build artifacts, you can open the same profile with the published runtime. This version was tested with the installer.

```sh
mise exec node@24.22.3 -- npm exec --yes --package=@deepseek-ai/dsh@0.2.3-alpha.2 -- dsh web
```
