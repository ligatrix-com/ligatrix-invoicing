# Contributing

Thank you for helping improve ligatrix-invoicing.

## Run and test

You need Node.js 20 or later. There is nothing to install.

```sh
node bin/invoice.mjs --help
npm test
npm run lint
npm run example
```

A property test that fails prints its seed; `INVOICING_SEED=<seed> npm test` replays that exact run.

## Branches

- Branch from `main`, with a short descriptive name: `fix/net-eom-in-december`, `feat/credit-notes`.
- Keep one change per branch, and rebase on `main` before opening a pull request.

## Commit style

- Write the subject in the imperative, under 72 characters: « Add credit notes to the register ».
- Use the body to say why the change is needed and what it replaces.
- Keep commits logical: a refactor and a behaviour change go in separate commits.

## Pull request checklist

- [ ] `npm test`, `npm run lint` and `npm run example` pass on Node.js 20 and 22
- [ ] New behaviour has tests, including the failure path
- [ ] A change to a figure has a fixture in `test/fixtures/tax-and-rounding.json`
- [ ] Journal entries still pass the ledger's schema; `schemas/` is changed only together with ligatrix-ledger
- [ ] README, `docs/` and `CHANGELOG.md` updated where behaviour changed
- [ ] No new runtime dependencies
