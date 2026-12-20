import type {
  PlaybookExecutionRequest,
  PlaybookExecutionResult,
  PlaybookRunnerCapabilities,
  PlaybookRuntimeHealth,
  PlaybookRuntimeMode,
} from "@pc/shared";

export interface PlaybookRunOptions {
  /** Optional abort signal triggered by caller cancellation or shutdown. */
  readonly signal?: AbortSignal;
}

/**
 * Control-plane abstraction over Playbook execution runtimes.
 *
 * Implementations (`SubprocessPlaybookRunner`, `DockerPlaybookRunner`,
 * `K8sPlaybookRunner`, etc.) encapsulate isolation, scheduling, resource
 * enforcement, and transport so `PlaybookService` stays runtime-agnostic.
 */
export interface PlaybookRunner {
  readonly capabilities: PlaybookRunnerCapabilities;
  run(
    request: PlaybookExecutionRequest,
    options?: PlaybookRunOptions,
  ): Promise<PlaybookExecutionResult>;
  healthCheck(): Promise<PlaybookRuntimeHealth>;
}

export type PlaybookRunnerFactory = () => PlaybookRunner;

/**
 * Simple registry for selecting an execution runner by configured mode.
 * Adding a new runtime backend only requires registering a factory.
 */
export class PlaybookRunnerRegistry {
  readonly #factories = new Map<PlaybookRuntimeMode, PlaybookRunnerFactory>();
  readonly #instances = new Map<PlaybookRuntimeMode, PlaybookRunner>();

  register(mode: PlaybookRuntimeMode, factory: PlaybookRunnerFactory): this {
    this.#factories.set(mode, factory);
    this.#instances.delete(mode);
    return this;
  }

  get(mode: PlaybookRuntimeMode): PlaybookRunner {
    const cached = this.#instances.get(mode);
    if (cached) return cached;

    const factory = this.#factories.get(mode);
    if (!factory) {
      throw new Error(
        `Playbook runtime mode "${mode}" is not registered. Registered modes: ${[...this.#factories.keys()].join(", ") || "(none)"}`,
      );
    }

    const runner = factory();
    this.#instances.set(mode, runner);
    return runner;
  }

  listModes(): PlaybookRuntimeMode[] {
    return [...this.#factories.keys()];
  }
}
