# packages

## Purpose

Internal workspace libraries imported by multiple apps (or intended for standalone
publishing). Standalone services belong in `apps/`; code used by only one app stays
inside that app until a second consumer exists.

## Layout

- `shared/` — TypeScript types, DTOs, and contracts shared across apps and packages
- `sdk/` — `@pc/sdk`, zero-heavy-dependency TypeScript HTTP client for the `/api/v1/*` Open API (supports both `pc_sk_` API Keys and auto-refreshing `pc_oat_` OAuth tokens)
- `cli/` — `@pc/cli` (`playcraft` binary), browser OAuth 2.0 PKCE CLI for humans and AI coding agents built on `@pc/sdk`
