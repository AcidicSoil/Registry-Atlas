import type { AssistantTurnRequest } from "../../core/assistant/assistantContracts";
import { parseCatalogRoute, type CatalogRoute } from "../../core/routes/catalogRoutes";
import { readAssistantScreenshot, streamAssistantTurn } from "../../data/assistantClient";
import { createAssistantThread } from "./assistantThread";
import {
  applyAssistantEvent,
  beginAssistantTurn,
  finishAssistantTurn,
  type AssistantTurn,
} from "./assistantTurn";

type OpenItem = (route: Extract<CatalogRoute, { slug: string }>) => void;

const messages = {
  running: "Searching…",
  complete: "Response complete.",
  cancelled: "Stopped. Results already found are still available.",
  timeout: "The request timed out. You can retry.",
  "budget-exhausted": "The research limit was reached. You can retry.",
  failed: "Ask Atlas is unavailable. You can retry.",
  interrupted: "The response ended early. You can retry.",
} satisfies Record<AssistantTurn["status"], string>;

function requiredControl<T extends HTMLElement>(dialog: HTMLDialogElement, selector: string): T {
  const element = dialog.querySelector<T>(selector);

  if (!element) throw new Error("Ask Atlas is missing " + selector);

  return element;
}

function panelControls(dialog: HTMLDialogElement) {
  return {
    close: requiredControl<HTMLButtonElement>(dialog, "[data-assistant-close]"),
    form: requiredControl<HTMLFormElement>(dialog, "[data-assistant-form]"),
    prompt: requiredControl<HTMLTextAreaElement>(dialog, "#askAtlasPrompt"),
    send: requiredControl<HTMLButtonElement>(dialog, "[data-assistant-send]"),
    stop: requiredControl<HTMLButtonElement>(dialog, "[data-assistant-stop]"),
    retry: requiredControl<HTMLButtonElement>(dialog, "[data-assistant-retry]"),
    status: requiredControl<HTMLElement>(dialog, "[data-assistant-status]"),
    transcript: requiredControl<HTMLElement>(dialog, "[data-assistant-transcript]"),
  };
}

function bindDialog(
  dialog: HTMLDialogElement,
  launcher: HTMLButtonElement,
  closeButton: HTMLButtonElement,
  prompt: HTMLTextAreaElement,
) {
  const mobile = window.matchMedia("(max-width: 860px)");
  const content = dialog.closest<HTMLElement>("#appContent");

  if (!content) throw new Error("Ask Atlas is missing its catalog shell");
  const shell = content;

  function canDock(): boolean {
    return !mobile.matches && shell.clientWidth >= 700;
  }

  function show(): void {
    const docked = canDock();

    dialog.dataset.docked = String(docked);

    if (docked) {
      shell.dataset.assistantOpen = "true";
      dialog.show();
    } else {
      delete shell.dataset.assistantOpen;
      dialog.showModal();
    }

    launcher.setAttribute("aria-expanded", "true");
    prompt.focus();
  }

  function close(): void {
    dialog.close();

    for (const preview of dialog.querySelectorAll("[data-assistant-screenshot]")) {
      preview.dispatchEvent(new Event("assistant-close"));
    }

    delete shell.dataset.assistantOpen;
    launcher.setAttribute("aria-expanded", "false");
    launcher.focus();
  }

  function adaptLayout(): void {
    if (!dialog.open || canDock() === (dialog.dataset.docked === "true")) return;

    dialog.close();
    show();
  }

  launcher.addEventListener("click", () => {
    if (dialog.open) close();
    else show();
  });
  new ResizeObserver(adaptLayout).observe(shell);
  mobile.addEventListener("change", adaptLayout);
  closeButton.addEventListener("click", close);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !dialog.matches(":modal")) {
      event.preventDefault();
      close();
    }
  });

  return close;
}

function isLocalResultLink(link: HTMLAnchorElement): boolean {
  return !link.target && link.origin === window.location.origin;
}

function resultRoute(event: MouseEvent): Extract<CatalogRoute, { slug: string }> | null {
  const modified = [event.ctrlKey, event.metaKey, event.shiftKey, event.altKey].some(Boolean);

  if (event.button !== 0 || modified || !(event.target instanceof Element)) return null;
  const link = event.target.closest("a");

  if (!link || !isLocalResultLink(link)) return null;
  const route = parseCatalogRoute(link.pathname, import.meta.env.BASE_URL);

  return route && "slug" in route ? route : null;
}

function bindResultLinks(dialog: HTMLDialogElement, close: () => void, openItem: OpenItem): void {
  dialog.addEventListener("click", (event) => {
    const route = resultRoute(event);

    if (!route) return;

    event.preventDefault();

    if (dialog.matches(":modal")) close();
    openItem(route);
  });
}

function followTranscript(transcript: HTMLElement, render: () => void): void {
  const nearEnd = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 48;

  render();

  if (nearEnd) transcript.scrollTop = transcript.scrollHeight;
}

function createConversation(
  controls: ReturnType<typeof panelControls>,
  endpoint: URL,
  catalogGeneration: string,
) {
  const conversationId = crypto.randomUUID();
  const basePath = import.meta.env.BASE_URL;
  const { form, prompt, send, stop, retry, status, transcript } = controls;
  let current: { turn: AssistantTurn; controller: AbortController } | undefined;
  let thread: ReturnType<typeof createAssistantThread> | undefined;

  function renderStatus(turn: AssistantTurn): void {
    const running = turn.status === "running";

    send.disabled = running;
    stop.hidden = !running;
    retry.hidden = running || turn.status === "complete";
    status.textContent = turn.statusMessage || messages[turn.status];
  }

  function settle(turn: AssistantTurn): void {
    if (current?.turn !== turn) return;

    thread?.settle(turn);
    renderStatus(turn);
  }

  async function consume(
    turn: AssistantTurn,
    view: ReturnType<typeof createAssistantThread>,
    controller: AbortController,
  ): Promise<void> {
    const request: AssistantTurnRequest = {
      conversationId,
      turnId: turn.id,
      resultRevision: turn.resultRevision,
      catalogGeneration,
      route: parseCatalogRoute(window.location.pathname, basePath) ?? { kind: "home" },
      message: turn.message,
      limits: { maxToolCalls: 12, maxPublisherJobs: 6, maxDurationMs: 45_000 },
    };

    const timeout = window.setTimeout(() => {
      finishAssistantTurn(turn, "timeout");
      controller.abort();
      settle(turn);
    }, request.limits.maxDurationMs + 5_000);

    try {
      for await (const event of streamAssistantTurn(endpoint, request, controller.signal)) {
        if (!applyAssistantEvent(turn, event)) continue;
        followTranscript(transcript, () => view.update(turn, event));

        if (event.kind === "terminal") break;
      }

      finishAssistantTurn(turn, "interrupted");
    } catch {
      finishAssistantTurn(turn, "failed");
    } finally {
      window.clearTimeout(timeout);
      settle(turn);
    }
  }

  function start(message: string, isRetry: boolean): void {
    const previous = current?.turn;

    const turn = beginAssistantTurn(
      crypto.randomUUID(),
      message,
      previous?.resultRevision ?? 0,
      isRetry ? previous?.cards : undefined,
    );

    const controller = new AbortController();

    if (isRetry && thread) {
      thread.retry();
    } else {
      thread = createAssistantThread(message, catalogGeneration, basePath, (id, signal) =>
        readAssistantScreenshot(endpoint, id, signal),
      );
      transcript.append(thread.element);
    }

    current = { turn, controller };
    transcript.scrollTop = transcript.scrollHeight;
    renderStatus(turn);
    prompt.focus();
    void consume(turn, thread, controller);
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const message = prompt.value.trim();

    if (!message || current?.turn.status === "running") return;
    prompt.value = "";
    start(message, false);
  });
  stop.addEventListener("click", () => {
    if (!current) return;

    finishAssistantTurn(current.turn, "cancelled");
    current.controller.abort();
    settle(current.turn);
    prompt.focus();
  });
  retry.addEventListener("click", () => {
    if (current && current.turn.status !== "running") start(current.turn.message, true);
  });
}

export function setupAssistantPanel(
  configuredEndpoint: string,
  generation: string,
  openItem: OpenItem,
): void {
  const endpoint = new URL(configuredEndpoint, window.location.origin);
  const launcher = document.getElementById("askAtlasLauncher");
  const dialog = document.getElementById("askAtlasPanel");

  if (!(launcher instanceof HTMLButtonElement) || !(dialog instanceof HTMLDialogElement)) return;

  if (!["https:", "http:"].includes(endpoint.protocol) || endpoint.username || endpoint.password)
    return;
  const controls = panelControls(dialog);

  const close = bindDialog(dialog, launcher, controls.close, controls.prompt);

  bindResultLinks(dialog, close, openItem);
  createConversation(controls, endpoint, generation);
  launcher.hidden = false;
}
