# Publishing Guide

This document describes how to publish `@just-buer/opencli` to npm.

## Prerequisites

- Node.js >= 20.0.0
- An [npm account](https://www.npmjs.com/signup)
- npm CLI logged in (`npm login`)

## First-Time Setup

### 1. Log in to npm

```bash
npm login
```

Follow the prompts to enter your username, password, email and OTP (if 2FA is enabled).

### 2. Verify your npm username matches the scope

The package is scoped under `@just-buer`. Make sure your npm username is `just-buer`, or that you have an npm organization named `just-buer`.

```bash
npm whoami
# should output: just-buer
```

If your npm username differs from `just-buer`, you have two options:

- **Create an npm organization** named `just-buer` at https://www.npmjs.com/org/create
- **Change the scope** in `package.json` to match your npm username: `@<your-npm-username>/opencli`

## Publishing

### Quick Publish

```bash
npm publish
```

This will automatically run `npm run build` (via the `prepublishOnly` script) and then publish to npm.

### Step-by-Step

```bash
# 1. Make sure tests pass
npm test

# 2. Build the project
npm run build

# 3. Preview what will be published (dry run)
npm publish --dry-run

# 4. Publish for real
npm publish
```

## Version Management

Before publishing a new version, bump the version number:

```bash
# Patch release (0.1.0 → 0.1.1) — bug fixes
npm version patch

# Minor release (0.1.0 → 0.2.0) — new features, backward compatible
npm version minor

# Major release (0.1.0 → 1.0.0) — breaking changes
npm version major
```

`npm version` will automatically:
1. Update the `version` field in `package.json`
2. Create a git commit
3. Create a git tag (e.g. `v0.2.0`)

Then publish and push:

```bash
npm publish
git push --follow-tags
```

## Installing the Published Package

After publishing, users can install it with:

```bash
# Install globally
npm install -g @just-buer/opencli

# Use the CLI
opencli --help
```

## Troubleshooting

| Problem | Solution |
|---------|----------|
| `npm ERR! 402 Payment Required` | Scoped packages default to private. Make sure `publishConfig.access` is `"public"` in `package.json`. |
| `npm ERR! 403 Forbidden` | Your npm username doesn't match the `@just-buer` scope. Create the org or change the scope. |
| `npm ERR! 403 ... cannot publish over previously published version` | You forgot to bump the version. Run `npm version patch` first. |
| `npm ERR! ENEEDAUTH` | You're not logged in. Run `npm login`. |

## Unpublishing

If you published by mistake, you can unpublish within 72 hours:

```bash
npm unpublish @just-buer/opencli@0.1.0
```

> **Warning**: Unpublishing a version that others depend on is discouraged. Prefer deprecating instead:
>
> ```bash
> npm deprecate @just-buer/opencli@0.1.0 "This version has been deprecated"
> ```
