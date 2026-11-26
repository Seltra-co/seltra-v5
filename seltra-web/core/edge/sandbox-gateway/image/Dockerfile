# core runtime image for the Cloudflare Sandbox (Step 3A). Built from the staged context produced by
# .github/workflows/deploy-sandbox-gateway.yml; see edge/sandbox-gateway/README.md.
# Native modules that compile (node-pty, better-sqlite3, ssh2, cpu-features) are built in this stage, on the
# same Debian release as the runtime stage. Compiling them on the CI runner links against the runner's newer glibc
# (GLIBC_2.42 on ubuntu-latest) and fails to load here (proven in CI run 5).
FROM node:24-bookworm AS native
WORKDIR /build
COPY runtime-native/package.json runtime-native/package-lock.json ./
# Only the modules that compile need to be built here. @vscode/ripgrep and dugite just download prebuilt binaries
# from GitHub (unauthenticated requests are rate-limited with a 403 inside a Docker build), so they keep the copies
# the CI runner already fetched.
RUN npm ci --no-audit --no-fund --ignore-scripts  && npm rebuild node-pty better-sqlite3 cpu-features ssh2 --no-audit --no-fund --foreground-scripts  && find node_modules/node-pty node_modules/better-sqlite3 -name '*.node' | sort

FROM node:24-bookworm-slim
ARG BUILD_SHA
ENV BUILD_SHA=$BUILD_SHA
ENV DYAD_WEB_RUNTIME=1
ENV DYAD_WEB_RUNTIME_ENTRY=1
ENV DYAD_USER_DATA=/workspace/userData
ENV DYAD_APPS_DIR=/workspace/apps
ENV DYAD_TMP_DIR=/workspace/tmp
ENV HOME=/workspace
# @swc/core 1.16+ validates its native-binding cache root and rejects every location in this sandbox: "/" is owned
# by a non-root uid, which the check treats as a parent writable by another user (a custom cache dir alone still
# fails; only the skip flag works). The app's dev server then exits on start and the preview never appears. The
# check protects a cache shared between users; this container is single-user and single-tenant, so skip it.
ENV SWC_NATIVE_BINDING_CACHE=/workspace/.swc-cache
ENV SWC_NATIVE_BINDING_CACHE_SKIP_SECURITY_CHECK=1
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /opt/dyad
RUN apt-get update && apt-get install -y --no-install-recommends git procps ripgrep curl iproute2 ca-certificates && rm -rf /var/lib/apt/lists/* && groupadd --gid 10001 dyad && useradd --uid 10001 --gid dyad --home-dir /workspace --no-create-home --shell /usr/sbin/nologin dyad && mkdir -p /workspace/userData /workspace/apps /workspace/tmp /opt/dyad/tmp && chown -R dyad:dyad /workspace /opt/dyad
RUN printf '%s\n' "$BUILD_SHA" > /opt/dyad/BUILD_SHA
COPY package.json package-lock.json ./
COPY node_modules ./node_modules
# Overlay the natives built for this image's glibc on top of the staged production node_modules.
COPY --from=native /build/node_modules/node-pty ./node_modules/node-pty
COPY --from=native /build/node_modules/better-sqlite3 ./node_modules/better-sqlite3
COPY --from=native /build/node_modules/cpu-features ./node_modules/cpu-features
COPY --from=native /build/node_modules/ssh2 ./node_modules/ssh2
RUN echo '== node-pty binaries after COPY node_modules' && find node_modules/node-pty -name '*.node' | sort
# Browser QA: the agent installs @playwright/test into the generated app and downloads Chromium on first use
# (src/ipc/utils/playwright_bootstrap.ts). The image only supplies Chromium's OS libraries and a writable
# browser cache. core has no playwright-core dependency to bake the browser itself (verify in Step 3A).
RUN npx --yes playwright-core@1.52.0 install-deps chromium && mkdir -p /ms-playwright && chown -R dyad:dyad /ms-playwright
# Browser QA: bake headless Chromium and playwright-core into the image so the agent (and the gateway's evidence
# step) can open the built app in a real browser without a first-use download. browser_qa.mjs is the runner.
ENV NODE_PATH=/usr/local/lib/node_modules
RUN npm install -g playwright-core@1.52.0 --no-audit --no-fund && playwright-core install chromium-headless-shell && chown -R dyad:dyad /ms-playwright
COPY --chown=dyad:dyad browser_qa.mjs ./browser_qa.mjs
RUN echo '== node-pty binaries after install-deps' && find node_modules/node-pty -name '*.node' | sort
COPY bootstrap.mjs ./bootstrap.mjs
COPY dist/runtime/runtime_main.js ./dist/runtime/runtime_main.js
COPY --chown=dyad:dyad worker ./worker
COPY drizzle ./drizzle
# core resolves the scaffold as <cwd>/scaffold (cwd = /opt/dyad); dependencies are preinstalled in it.
COPY --chown=dyad:dyad scaffold ./scaffold
COPY --chown=dyad:dyad assets/icon/seltra-mark.png ./assets/icon/seltra-mark.png
USER dyad:dyad
ENV RUNTIME_RPC_HOST=127.0.0.1
ENV RUNTIME_RPC_PORT=8787
ENV PORT=8788
EXPOSE 8787 8788
ENTRYPOINT ["node", "/opt/dyad/bootstrap.mjs"]
