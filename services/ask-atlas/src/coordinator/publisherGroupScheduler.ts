interface PublisherGroupOutcome<Group, Result> {
  group: Group;
  result: PromiseSettledResult<Result>;
}

interface PublisherGroupSchedule<Group, Result> {
  concurrency: number;
  signal: AbortSignal;
  runGroup: (group: Group, signal: AbortSignal) => Promise<Result>;
  onOutcome: (outcome: PublisherGroupOutcome<Group, Result>) => void;
}

/** Delivers outcomes in completion order and returns those delivered before cancellation. */
export async function schedulePublisherGroups<Group, Result>(
  groups: readonly Group[],
  { concurrency, signal, runGroup, onOutcome }: PublisherGroupSchedule<Group, Result>,
) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
    throw new RangeError("Publisher group concurrency must be a positive integer");
  }

  const outcomes: PublisherGroupOutcome<Group, Result>[] = [];

  if (signal.aborted || groups.length === 0) {
    return { outcomes, cancelled: signal.aborted };
  }

  let nextIndex = 0;
  let stopped = false;

  function deliver(group: Group, result: PromiseSettledResult<Result>) {
    if (stopped || signal.aborted) return;

    const outcome = { group, result };

    outcomes.push(outcome);
    onOutcome(outcome);
  }

  function work() {
    return new Promise<void>((resolve, reject) => {
      async function settle(group: Group, pending: Promise<Result>) {
        let result: PromiseSettledResult<Result>;

        try {
          result = { status: "fulfilled", value: await pending };
        } catch (reason) {
          result = { status: "rejected", reason };
        }

        deliver(group, result);
        startNext();
      }

      function startNext() {
        while (!stopped && !signal.aborted && nextIndex < groups.length) {
          const group = groups[nextIndex++];

          try {
            void settle(group, runGroup(group, signal)).catch(reject);

            return;
          } catch (reason) {
            deliver(group, { status: "rejected", reason });
          }
        }

        resolve();
      }

      startNext();
    });
  }

  let cancel!: () => void;

  const cancellation = new Promise<void>((resolve) => {
    cancel = resolve;
  });

  signal.addEventListener("abort", cancel, { once: true });

  try {
    const workers = Array.from({ length: Math.min(concurrency, groups.length) }, work);

    await Promise.race([Promise.all(workers), cancellation]);

    return { outcomes, cancelled: signal.aborted };
  } finally {
    stopped = true;
    signal.removeEventListener("abort", cancel);
  }
}
