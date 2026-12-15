# Contributing to Kiln Orchestrator

Thank you for your interest in Kiln Orchestrator. This guide shows how to set up the repository, run the checks, and send a change.

## Set up

Use Node.js 22, 24, or 26 and later.

```sh
npm install
npm run build
node dist/main.js --version
```

## Make a change

1. Create a branch for your change.
2. Add or update tests for the behavior that you change.
3. Update the user docs in `docs/guide/` when public behavior changes.
4. Add a changeset when a user-facing behavior changes. Use `npx changeset` or create a file in `.changeset/`.
5. Run the checks.

```sh
npm run typecheck
npm run lint
npm test
npm run api:report -- --check
```

The local container tests need Docker and Podman:

```sh
npm run test:local
```

The normal test suite does not start real containers. CI does not run `npm run test:local`.

## Pull requests

- Keep one pull request focused on one change.
- Explain the problem, the change, and the checks that you ran.
- Do not commit credentials, `.env` files, logs, or generated run output.

## Issues

Use GitHub issues for bug reports and feature requests. Include the Kiln version, your OS, the agent, and the sandbox provider.

## Security

Do not report security vulnerabilities in a public issue. See [SECURITY.md](./SECURITY.md).

## License

By contributing, you agree that your contributions use the MIT license in [LICENSE](./LICENSE).
