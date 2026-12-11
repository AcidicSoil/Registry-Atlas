import type { AssistantCard, AssistantEvent } from "../../data/assistantClient";

type Terminal = Extract<AssistantEvent, { kind: "terminal" }>;

type Progress = Extract<AssistantEvent, { kind: "progress" }>;

export type TurnStatus = "running" | Terminal["status"] | "interrupted";

export interface AssistantTurn {
  id: string;
  message: string;
  sequence: number;
  resultRevision: number;
  status: TurnStatus;
  statusMessage?: string;
  cards: Map<string, AssistantCard>;
  publishers: Map<string, Progress>;
  text: string;
}

export function beginAssistantTurn(
  id: string,
  message: string,
  resultRevision: number,
  retainedCards?: ReadonlyMap<string, AssistantCard>,
): AssistantTurn {
  return {
    id,
    message,
    sequence: -1,
    resultRevision,
    status: "running",
    cards: new Map(retainedCards),
    publishers: new Map(),
    text: "",
  };
}

export function finishAssistantTurn(
  turn: AssistantTurn,
  status: Exclude<TurnStatus, "running">,
  message?: string,
): void {
  if (turn.status !== "running") return;
  turn.status = status;
  turn.statusMessage = message;

  for (const [publisher, event] of turn.publishers) {
    if (!["queued", "running"].includes(event.status)) continue;

    turn.publishers.set(publisher, {
      ...event,
      status: status === "cancelled" ? "cancelled" : "unavailable",
      message: status === "cancelled" ? "Stopped." : "Research did not finish.",
    });
  }
}

function appendResultDetail(
  turn: AssistantTurn,
  event: Extract<AssistantEvent, { kind: "evidence" | "screenshot" }>,
): void {
  const card = turn.cards.get(event.selectionId);

  if (!card) return;

  if (event.kind === "evidence") {
    card.evidence = [...card.evidence, event.evidence];
  } else {
    const screenshots = new Map(card.screenshots.map((shot) => [shot.artifactId, shot]));

    screenshots.set(event.screenshot.artifactId, event.screenshot);
    card.screenshots = [...screenshots.values()];
  }
}

function candidateIdentity(candidate: AssistantCard["candidate"]): string {
  const fields =
    candidate.kind === "atlas"
      ? [
          candidate.kind,
          candidate.id,
          candidate.generation,
          candidate.namespace,
          candidate.slug,
          candidate.routePath,
        ]
      : [candidate.kind, candidate.publisherUrl, candidate.sourceUrl];

  return JSON.stringify(fields);
}

function hasChangedIdentity(previous: AssistantCard | undefined, next: AssistantCard): boolean {
  return (
    previous !== undefined &&
    candidateIdentity(previous.candidate) !== candidateIdentity(next.candidate)
  );
}

function updateResult(
  turn: AssistantTurn,
  event: Extract<AssistantEvent, { kind: "result" }>,
): boolean {
  if (event.resultRevision < turn.resultRevision) return false;
  const { result } = event;
  const previous = turn.cards.get(result.selectionId);

  if (hasChangedIdentity(previous, result)) return false;

  turn.resultRevision = event.resultRevision;
  const screenshots = new Map(previous?.screenshots.map((shot) => [shot.artifactId, shot]));

  for (const shot of result.screenshots) screenshots.set(shot.artifactId, shot);

  const evidence = new Map(
    [...(previous?.evidence ?? []), ...result.evidence].map((entry) => [
      JSON.stringify(entry),
      entry,
    ]),
  );

  turn.cards.set(result.selectionId, {
    ...result,
    evidence: [...evidence.values()],
    screenshots: [...screenshots.values()],
  });

  return true;
}

function acceptsEvent(turn: AssistantTurn, event: AssistantEvent): boolean {
  return turn.status === "running" && event.turnId === turn.id && event.sequence > turn.sequence;
}

export function applyAssistantEvent(turn: AssistantTurn, event: AssistantEvent): boolean {
  if (!acceptsEvent(turn, event)) return false;

  turn.sequence = event.sequence;

  switch (event.kind) {
    case "result":
      return updateResult(turn, event);
    case "text":
      turn.text += event.text;
      break;
    case "terminal":
      finishAssistantTurn(turn, event.status, event.message);
      break;
    case "progress":
      turn.publishers.set(event.publisher, event);
      break;
    case "evidence":
    case "screenshot":
      appendResultDetail(turn, event);
      break;
  }

  return true;
}
