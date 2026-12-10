# apps/web

## Purpose

React 19 + Ant Design Pro web console (static SPA) for `agentic-function`.
Server-side business logic belongs in `apps/api/`, and contracts shared with the
API belong in `packages/shared/`.

## Layout

- `src/` — application bootstrap, root router, and provider composition
  - `src/api/` — HTTP client wrapper and typed API request functions; no UI state or React components
  - `src/auth/` — authentication context, session state, and route/permission guards
  - `src/components/` — reusable layout shells and cross-page UI components
  - `src/pages/` — route-level page components composed from Ant Design Pro, `src/components/`, and `src/api/`
  - `src/preferences/` — i18n message catalogs, locale context, and light/dark theme context
  - `src/utils/` — pure frontend helpers (such as URL query parsing and synchronization) with no UI or API dependencies

## Rules

- Route all backend requests through `src/api/` instead of calling `fetch` directly inside pages or components.
- Follow the project UI design specifications in `.agents/skills/af-design/specs/` when adding or modifying pages, menus, tables, or routes.
