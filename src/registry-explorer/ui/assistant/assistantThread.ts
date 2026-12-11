import type { AssistantEvent } from "../../data/assistantClient";
import { assistantElement, createAssistantCard, type LoadScreenshot } from "./assistantCard";
import type { AssistantTurn } from "./assistantTurn";

export function createAssistantThread(
  message: string,
  generation: string,
  basePath: string,
  loadScreenshot: LoadScreenshot,
) {
  const element = assistantElement("section", "mb-5 grid gap-3");

  const prompt = assistantElement(
    "p",
    "m-0 whitespace-pre-wrap break-words rounded-lg bg-atlas-secondary p-3 text-sm",
    message,
  );

  const response = assistantElement(
    "p",
    "m-0 whitespace-pre-wrap break-words text-sm empty:hidden",
  );

  const results = assistantElement("div", "grid gap-2");
  const progress = assistantElement("details", "rounded-md border border-atlas-border px-2 py-1");
  const summary = assistantElement("summary", "cursor-pointer py-1 text-sm", "Publisher progress");

  const progressRows = assistantElement(
    "ul",
    "m-0 grid list-none gap-2 p-1 text-sm text-atlas-muted-foreground",
  );

  const cards = new Map<string, ReturnType<typeof createAssistantCard>>();
  const publishers = new Map<string, HTMLElement>();

  response.setAttribute("aria-live", "polite");
  progress.hidden = true;
  progress.append(summary, progressRows);
  element.append(prompt, response, results, progress);

  function updatePublisher(event: Extract<AssistantEvent, { kind: "progress" }>): void {
    let row = publishers.get(event.publisher);

    if (!row) {
      row = assistantElement("li", "break-words");
      publishers.set(event.publisher, row);
      progressRows.append(row);
    }

    row.textContent =
      event.publisher + " · " + event.status.replace("-", " ") + " — " + event.message;
    progress.hidden = false;
    summary.textContent = "Publisher progress (" + publishers.size + ")";
  }

  function updateCard(turn: AssistantTurn, selectionId: string): void {
    const card = turn.cards.get(selectionId);

    if (!card) return;
    let view = cards.get(selectionId);

    if (!view) {
      view = createAssistantCard(generation, basePath, loadScreenshot);
      cards.set(selectionId, view);
      results.append(view.element);
    }

    view.update(card);
  }

  function update(turn: AssistantTurn, event: AssistantEvent): void {
    switch (event.kind) {
      case "text":
        response.textContent = turn.text;
        break;
      case "result":
        updateCard(turn, event.result.selectionId);
        break;
      case "evidence":
      case "screenshot":
        updateCard(turn, event.selectionId);
        break;
      case "progress":
        updatePublisher(event);
        break;
    }
  }

  function retry(): void {
    response.textContent = "";
    progress.hidden = true;
    progressRows.replaceChildren();
    publishers.clear();
  }

  function settle(turn: AssistantTurn): void {
    for (const event of turn.publishers.values()) updatePublisher(event);
  }

  return { element, update, retry, settle };
}
