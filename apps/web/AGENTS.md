# apps/web

## Purpose

React 19 + Ant Design Pro web console (static SPA) for **Playcraft**.
Server-side business logic belongs in `apps/api/`, and contracts shared with the
API belong in `packages/shared/`.

## Layout

- `src/` — application bootstrap, root router, and provider composition
  - `src/api/` — HTTP client wrapper and typed API request functions; no UI state or React components
  - `src/auth/` — authentication context, session state, and route/permission guards
  - `src/components/` — reusable layout shells and cross-page UI components (including `AgentBuildModal`, `AgentBuildProgressDrawer`, `ConnectorBindingsCard`, `ConnectorDrawers`, `ConnectorAiSidebar`, `SchemaPanelCard`, `TestSuiteCard`, and `PlaybookIconPicker`)
  - `src/pages/` — route-level page components composed from Ant Design Pro, `src/components/`, and `src/api/` (including `PlaybooksPage`, `PlaybookEditorPage`, `PlaybookDetailPage`, `ConnectorsPage`, `ConnectorEditorPage`, and `ConnectorDetailPage`)
  - `src/preferences/` — i18n message catalogs, locale context, and light/dark theme context
  - `src/utils/` — pure frontend helpers (such as URL query parsing and synchronization) with no UI or API dependencies

## Rules

- Route all backend requests through `src/api/` instead of calling `fetch` directly inside pages or components.
- Before adding or modifying UI pages, menus, tables, or routes, run `python3 .agents/skills/pc-taste/scripts/list-tastes.py --scope ui` to discover Taste metadata, then read only the full text of the matching documents under `.agents/skills/pc-taste/tastes/`. Never rely on memory after context compaction or across phases—re-load matching Taste documents on demand.
- High-frequency UI red lines (full principles live in the loaded Taste documents): do not place explanatory paragraphs or `<Alert>` banners for non-blocking states (express state via `Tag` or active highlight), and do not hardcode colors instead of Ant Design semantic tokens.
