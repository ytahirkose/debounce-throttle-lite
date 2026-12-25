# Releasing debounce-throttle-lite

`.github/workflows/publish.yml` publishes pushed `v*.*.*` tags using npm trusted publishing (OIDC) with SLSA provenance attestation.

## One-time setup

1. On npmjs.com (`https://www.npmjs.com/package/debounce-throttle-lite/access`), register **Trusted Publisher → GitHub Actions**:
   - Owner: `ytahirkose`
   - Repository: `debounce-throttle-lite`
   - Workflow filename: `publish.yml`
   - Environment: `npm`
2. Ensure GitHub Environment `npm` exists (`Settings → Environments → npm`).

## Each release

1. Bump version (`npm version X.Y.Z --no-git-tag-version`), update `CHANGELOG.md`, `demo/index.html`, and `SECURITY.md`.
2. Run `npm run typecheck && npm run lint && npm test && npm run build && npm run test:dist && npm run test:runtime && npm run test:pack`.
3. Push `main`, then `git tag vX.Y.Z && git push origin vX.Y.Z`.
