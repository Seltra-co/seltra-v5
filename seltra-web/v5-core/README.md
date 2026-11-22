# Seltra

Seltra is an AI-powered app builder for creating and iterating on web applications. This repository contains the Seltra Builder desktop application and its browser-based development runtime.

Seltra Builder helps you turn a description into a working app, inspect and edit its code, and preview changes as you build. It supports configurable AI providers and models; available capabilities depend on the provider and the runtime you use.

## Run Seltra Builder

### Desktop development

Requirements: Node.js and npm. Install dependencies and start the Electron application:

```sh
npm install
npm start
```

On first launch, Seltra creates its local application data. To enable Git hooks for development, run:

```sh
npm run init-precommit
```

### Browser-based web runtime

The web runtime runs locally and provides a browser interface to Seltra Builder. It requires Node.js 24 and a configured `.env.web` file. On first run, the command creates `.env.web` from `.env.web.example` and exits with setup instructions.

```sh
npm run web:dev
```

Set the gateway administrator credentials and the model provider values you have in `.env.web`, then run the command again and open `http://localhost:8080`. Keep credentials and API keys in your local environment file; never commit them.

For the integrated Seltra frontend, Backend, and v5-core development stack, run `npm run web:dev` from the workspace root. That launcher starts v5-core and forwards only `CORE_TOKEN_SECRET`, `CORE_SERVICE_SECRET`, and `NEST_INTERNAL_URL` from `backend/.env`; it does not copy the Backend `DATABASE_URL` into v5-core. Explicit Core secret values must match the Backend. Running v5-core directly remains a standalone mode unless all three integration values are configured.

Additional web runtime commands:

```sh
npm run web:build
npm run web:test
npm run web:e2e
```

See the [web runtime runbook](./docs/web-port/RUNBOOK.md) for detailed configuration and verification steps.

## Development

Useful checks include:

```sh
npm run ts
npm test
npm run lint
npm run fmt:check
```

For contribution guidance and end-to-end testing instructions, read [CONTRIBUTING.md](./CONTRIBUTING.md). The architecture guides are in [`docs/`](./docs/).

## License

Files outside `src/pro` are licensed under Apache License 2.0; see [LICENSE](./LICENSE). Files in `src/pro` are licensed under the Fair Source License defined in [`src/pro/LICENSE`](./src/pro/LICENSE).
