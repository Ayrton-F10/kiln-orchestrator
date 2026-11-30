# Install Kiln in DeepSeek Harness

## Build and launch together

From the Kiln checkout, run the [launcher](../dhs-kiln.sh) with your DeepSeek Harness checkout and the project you want Kiln to manage.

```sh
mise exec node@24.22.3 -- ./dhs-kiln.sh /path/to/deepseek-harness /path/to/your/project
```

The launcher runs `pnpm install` and `pnpm run build` when it detects a missing or incomplete Harness build. It installs Kiln in the Web profile if needed, starts Kiln and `pnpm dsh web`, and copies the ready `/kiln/` URL to your clipboard. It prints the URL even if the clipboard is unavailable. Sign in using the `dsh` Web URL, then select **Kiln** in the sidebar. The copied URL opens the full dashboard. Press Ctrl+C to stop both processes.

The Harness checkout defaults to `~/projects/deepseek-harness`, and the project defaults to the current directory. The launcher uses the existing Kiln version and configured port when the profile already has an installation. To update Kiln, run the installer below before launching again.

## Install or update separately

Run the [installer](../scripts/install-kiln-in-dsh.ts) from your Kiln checkout. It builds Kiln, installs the package into your local `dsh` Web profile, and creates a private bridge token file. Run the same command after pulling or editing Kiln to update the plugin, including when the package version has stayed the same.

Use a built DeepSeek Harness checkout with Node 24.22.3 or later in the 24.x line, or Node 26.13.1 or newer. The installer uses the checkout's `apps/cli/lib/bin.js` and needs `npm` and `pnpm` on `PATH`. Install Kiln's development dependencies with `npm ci` if needed.

```sh
cd /path/to/kiln
mise exec node@24.22.3 -- npx tsx scripts/install-kiln-in-dsh.ts /path/to/deepseek-harness
```

If Node 24.22.3 is missing from Mise, run `mise install node@24.22.3` first. If the Harness checkout is missing dependencies or build artifacts, run `pnpm install` and `pnpm run build` there under a supported Node version.

The installer adds the Kiln bridge and native panel to `${DSH_HOME:-$HOME/.dsh}/profiles/web`. A new Kiln entry uses port `4747`. An existing Kiln entry keeps its configuration, including a custom port. The installer keeps local package archives in `${DSH_HOME:-$HOME/.dsh}/cache/kiln` so the profile can reinstall its pinned build.

## Open Kiln in dsh

Start Kiln from the project you want it to manage. Use the port in your Web profile's Kiln entry.

```sh
export KILN_DSH_TOKEN_FILE="$HOME/.config/kiln/dsh-token"
cd /path/to/your/project
node /path/to/kiln/dist/main.js dashboard --port 4747
```

In another terminal, launch the built Web app from your DeepSeek Harness checkout.

```sh
cd /path/to/deepseek-harness
export KILN_DSH_TOKEN_FILE="$HOME/.config/kiln/dsh-token"
mise exec node@24.22.3 -- node apps/cli/lib/bin.js web
```

Sign in with the printed Web URL and select **Kiln** in the sidebar. Choose a project, describe the task, and launch an orchestration. The panel shows live phases and lets you abort an active orchestration or rerun an eligible failed phase. Select a chat session to return to it. Use **Open full dashboard** for diffs, reports, and settings. Keep Kiln running while you use the dashboard. After an update, restart both processes to load the new build.

If you set `KILN_DSH_TOKEN_FILE` during installation, use the same file in both launch terminals. If you set `DSH_HOME` during installation, use the same home when launching `dsh`.

If the local CLI can install the package but its Web app is missing build artifacts, you can open the same profile with the published runtime. This version was tested with the installer.

```sh
mise exec node@24.22.3 -- npm exec --yes --package=@deepseek-ai/dsh@0.2.3-alpha.2 -- dsh web
```
