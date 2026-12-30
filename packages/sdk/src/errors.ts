export interface PlaycraftApiErrorOptions {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly traceId?: string;
  readonly details?: unknown;
}

export class PlaycraftApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly traceId?: string;
  readonly details?: unknown;

  constructor(options: PlaycraftApiErrorOptions) {
    super(options.message);
    this.name = "PlaycraftApiError";
    this.status = options.status;
    this.code = options.code;
    this.traceId = options.traceId;
    this.details = options.details;
  }
}

export class PlaycraftTimeoutError extends Error {
  readonly executionId: string;
  readonly timeoutMs: number;

  constructor(executionId: string, timeoutMs: number) {
    super(
      `Timed out after ${timeoutMs}ms waiting for execution ${executionId}`,
    );
    this.name = "PlaycraftTimeoutError";
    this.executionId = executionId;
    this.timeoutMs = timeoutMs;
  }
}
