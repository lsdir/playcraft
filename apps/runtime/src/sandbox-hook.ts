import module, { isBuiltin } from "node:module";

/**
 * Registers a Node.js module resolution hook inside the sandboxed worker
 * right before loading user playbook code. Only the single playbook entry
 * file URL and allowlisted `node:*` built-in modules may be imported —
 * blocking `node:net`, `node:http`, `node:https`, `node:fs`, `node:child_process`,
 * and dynamic `Function("return import('node:net')")()` escapes alike.
 */
export function installSandboxModuleHook(
  allowedEntryUrl: string,
  allowedBuiltins: readonly string[],
): void {
  if (typeof module.registerHooks !== "function") return;

  const allowedSet = new Set<string>(allowedBuiltins);
  module.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === allowedEntryUrl) {
        return nextResolve(specifier, context);
      }
      if (isBuiltin(specifier)) {
        const normalized = specifier.startsWith("node:")
          ? specifier
          : `node:${specifier}`;
        if (allowedSet.has(normalized)) {
          return nextResolve(specifier, context);
        }
        throw new Error(
          `Sandbox blocked builtin import "${specifier}": direct network, filesystem, and process modules are disabled`,
        );
      }
      throw new Error(
        `Sandbox blocked module import "${specifier}": only allowlisted node:* builtins are permitted`,
      );
    },
  });
}
