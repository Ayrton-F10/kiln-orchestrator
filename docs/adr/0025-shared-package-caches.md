# The sandbox shares the host's package caches

## Context

A native sandbox provider (`bwrap()`, `seatbelt()`) has no image: the agent
runs the host's own toolchain, and the host's home directory is hidden behind
a private one (ADR 0024). That private home is empty, so `~/.npm`,
`~/.cache/pip` and `~/.cargo` are empty inside the sandbox too, and every
`npm install`, `pip install` or `cargo build` re-downloads what the host has
already downloaded. On a warm host that is minutes per iteration, and it is
the whole reason a native sandbox feels slower than a container image that
baked its dependencies in.

The image-based providers solve the same problem the other way round: the
Dockerfile copies the manifests and installs the dependencies at build time.
A native sandbox has no build step and no image to change, so the cache has to
come from the host.

The agent's home is deliberately private, so the caches cannot simply be
inside it: the host's `~/.npm` is hidden along with the host's logins and
SSH keys. Sharing a cache therefore means sharing a host directory that the
agent can write to.

## Decision

The native sandbox providers mount the host's package caches, read-write, and
link them into the sandbox's private home.

- **Which caches.** `packageCaches: true` detects them from the project's
  manifests (`src/projectToolchain.ts`): the JavaScript package manager the
  project uses — its `packageManager` field, then its lockfile, then npm —
  plus the caches of each language the project uses (cargo, pip, uv, go,
  gradle, maven). A list of host paths names them explicitly, and `false`
  asks for none.
- **Where they appear.** A cache is mounted read-write at its host path, and
  linked into the sandbox's home at the same relative path (`~/.npm` becomes
  `$HOME/.npm`), so the tool finds it where it looks without being told. A
  cache outside the home is mounted, and gets no link.
- **Only what exists.** A cache dir the host doesn't have is left out: there
  is nothing to share.
- **The project's setting wins over nothing, the provider's option wins over
  the project.** `bwrap({ packageCaches: false })` turns the caches off for
  that provider; without it, the project's `.sandcastle/config.json` setting
  applies.

The cost is explicit: **a mounted cache is host state the agent can read and
write.** The agent can see the packages you have downloaded, and it can
change them — including a cache that holds a private package you published
from this machine. The user's guide says so in those words.

## Considered Options

- **Copy the cache into the sandbox.** Rejected: the copy is the download
  again, plus the disk, and it goes stale the moment the host installs
  something.
- **Mount the caches read-only.** Rejected: every package manager writes to
  its cache (a lockfile, a metadata file, a partial download), so a
  read-only cache makes installs fail rather than merely not benefit.
- **Bind-mount the host's home.** Rejected: the home holds the agent logins,
  the SSH keys and every other repo (ADR 0024).
- **Pre-bake the caches into an image.** Rejected for native sandboxes: there
  is no image, and the host's cache is exactly what the image would have to
  be built from.

## Consequences

- An install inside a native sandbox reuses the host's downloaded packages,
  so a warm host starts fast.
- The agent can write to the host's package caches, and can read what is in
  them. A project that must not see the host's private packages turns the
  caches off.
- The caches that are shared are the ones the project's manifests name, so a
  project that uses no Python never shares a Python cache.
- The image-based providers mount the same caches, at the container home
  instead of the host path, because inside a container the host path means
  nothing.
