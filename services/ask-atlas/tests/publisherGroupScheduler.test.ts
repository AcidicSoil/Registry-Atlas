import { describe, expect, it, vi } from "vitest";
import { schedulePublisherGroups } from "../src/coordinator/publisherGroupScheduler.ts";

function defer<Value = void>() {
  let resolve!: (value: Value) => void;
  let reject!: (reason: Error) => void;

  const promise = new Promise<Value>((fulfill, fail) => {
    resolve = fulfill;
    reject = fail;
  });

  return { promise, resolve, reject };
}

describe("publisher group scheduler", () => {
  it("overlaps groups up to the cap and delivers a fast result while a slow group is pending", async () => {
    const slow = defer<string>();
    const fast = defer<string>();
    const queuedStarted = defer();
    const signal = new AbortController().signal;
    const onOutcome = vi.fn();

    const runGroup = vi.fn(async (group: string) => {
      if (group === "slow") return slow.promise;

      if (group === "fast") return fast.promise;

      queuedStarted.resolve();

      return "queued evidence";
    });

    const scheduled = schedulePublisherGroups(["slow", "fast", "queued"], {
      concurrency: 2,
      signal,
      runGroup,
      onOutcome,
    });

    expect(runGroup.mock.calls).toEqual([
      ["slow", signal],
      ["fast", signal],
    ]);
    fast.resolve("fast evidence");
    await queuedStarted.promise;

    const fastOutcome = { group: "fast", result: { status: "fulfilled", value: "fast evidence" } };

    expect(onOutcome).toHaveBeenNthCalledWith(1, fastOutcome);
    expect(runGroup).toHaveBeenCalledTimes(3);

    slow.resolve("slow evidence");
    await expect(scheduled).resolves.toEqual({
      cancelled: false,
      outcomes: [
        fastOutcome,
        { group: "queued", result: { status: "fulfilled", value: "queued evidence" } },
        { group: "slow", result: { status: "fulfilled", value: "slow evidence" } },
      ],
    });
  });

  it("keeps delivered results on abort and skips queued and late outcomes", async () => {
    const controller = new AbortController();
    const slow = defer<string>();
    const reason = new Error("Stopped");
    const onOutcome = vi.fn(() => controller.abort(reason));
    const runGroup = vi.fn(async (group: string) => (group === "slow" ? slow.promise : "evidence"));

    const scheduled = schedulePublisherGroups(["slow", "ready", "queued"], {
      concurrency: 2,
      signal: controller.signal,
      runGroup,
      onOutcome,
    });

    const completed = { group: "ready", result: { status: "fulfilled", value: "evidence" } };
    const result = await scheduled;

    expect(result).toEqual({ cancelled: true, outcomes: [completed] });
    expect(runGroup).toHaveBeenCalledTimes(2);
    expect(runGroup).toHaveBeenCalledWith("slow", controller.signal);
    expect(controller.signal.reason).toBe(reason);

    slow.reject(new Error("Late failure"));
    await expect(slow.promise).rejects.toThrow("Late failure");

    expect(onOutcome.mock.calls).toEqual([[completed]]);
    expect(result.outcomes).toEqual([completed]);
  });

  it("starts no groups when the signal is already aborted", async () => {
    const runGroup = vi.fn(async () => "unused evidence");
    const onOutcome = vi.fn();

    await expect(
      schedulePublisherGroups(["queued"], {
        concurrency: 1,
        signal: AbortSignal.abort(),
        runGroup,
        onOutcome,
      }),
    ).resolves.toEqual({ cancelled: true, outcomes: [] });
    expect(runGroup).not.toHaveBeenCalled();
    expect(onOutcome).not.toHaveBeenCalled();
  });

  it("continues dispatching when a group fails", async () => {
    const reason = new Error("Publisher unavailable");
    const onOutcome = vi.fn();

    const result = await schedulePublisherGroups(["unavailable", "ready"], {
      concurrency: 1,
      signal: new AbortController().signal,
      async runGroup(group) {
        if (group === "unavailable") throw reason;

        return "evidence";
      },
      onOutcome,
    });

    expect(result.outcomes).toEqual([
      { group: "unavailable", result: { status: "rejected", reason } },
      { group: "ready", result: { status: "fulfilled", value: "evidence" } },
    ]);
    expect(onOutcome).toHaveBeenCalledTimes(2);
  });
});
