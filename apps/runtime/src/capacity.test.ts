import { describe, expect, it } from "vitest";
import { RuntimeCapacityManager } from "./capacity.ts";

describe("RuntimeCapacityManager", () => {
  it("enforces maxConcurrency on primary pool and transitions between ready and saturated", () => {
    const cap = new RuntimeCapacityManager({
      nodeId: "node-a",
      maxConcurrency: 2,
      interactiveMaxConcurrency: 2,
    });

    expect(cap.snapshot()).toMatchObject({
      nodeId: "node-a",
      maxConcurrency: 2,
      activeCount: 0,
      availableSlots: 2,
      status: "ready",
    });

    const c1 = cap.tryAcquire("playbooks", "exec-1");
    const c2 = cap.tryAcquire("playbooks", "exec-2");
    expect(c1).not.toBeNull();
    expect(c2).not.toBeNull();
    expect(cap.isSaturated("playbooks")).toBe(true);
    expect(cap.snapshot().status).toBe("saturated");
    expect(cap.snapshot().availableSlots).toBe(0);

    // 3rd acquisition must be rejected while saturated
    expect(cap.tryAcquire("playbooks", "exec-3")).toBeNull();

    // Interactive pool remains available independently (prevents parent->child deadlock)
    expect(cap.isSaturated("interactive")).toBe(false);
    const sub = cap.tryAcquire("interactive", "sub-1");
    expect(sub).not.toBeNull();
    expect(cap.activeInteractiveCount).toBe(1);

    // Releasing a primary slot immediately restores capacity
    cap.release("exec-1");
    expect(cap.isSaturated("playbooks")).toBe(false);
    expect(cap.snapshot().status).toBe("ready");
    expect(cap.snapshot().availableSlots).toBe(1);

    const c3 = cap.tryAcquire("playbooks", "exec-3");
    expect(c3).not.toBeNull();

    cap.release("exec-2");
    cap.release("exec-3");
    cap.release("sub-1");
    expect(cap.totalActiveCount).toBe(0);
  });

  it("aborts specific executions on cancel and blocks new slots while draining", () => {
    const cap = new RuntimeCapacityManager({ maxConcurrency: 3 });
    const c1 = cap.tryAcquire("playbooks", "exec-1");
    const c2 = cap.tryAcquire("playbooks", "exec-2");
    expect(c1?.signal.aborted).toBe(false);
    expect(c2?.signal.aborted).toBe(false);

    expect(cap.cancel("exec-1")).toBe(true);
    expect(c1?.signal.aborted).toBe(true);
    expect(c2?.signal.aborted).toBe(false);
    expect(cap.cancel("nonexistent")).toBe(false);

    cap.beginDrain();
    expect(cap.snapshot().status).toBe("draining");
    expect(cap.tryAcquire("playbooks", "exec-3")).toBeNull();

    cap.abortAll();
    expect(c2?.signal.aborted).toBe(true);
  });
});
