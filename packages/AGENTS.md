# packages

## Purpose

Internal workspace libraries imported by multiple apps (or intended for standalone
publishing). Standalone services belong in `apps/`; code used by only one app stays
inside that app until a second consumer exists.

## Layout

- `shared/` — TypeScript types, DTOs, and contracts shared across apps
