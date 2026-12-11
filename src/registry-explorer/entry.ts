import "@ui-sdk/web/command";
import "@ui-sdk/web/combobox";
import "@ui-sdk/web/dialog";
import "@ui-sdk/web/popover";
import { initRegistryExplorer, type ShellController } from "./ui";
import { loadRegistries } from "./data/loadRegistries";
import { loadedRuntimeGeneration } from "./data/runtimeJson";
import { attachCatalogLinkPreviews } from "./ui/catalog/catalogLinkPreview";
import { loadComponentPreviews } from "./ui/componentPreviews";
import { setupAppShellPanels } from "./ui/shell/appShellPanels";
import { setupRegistryProfilePanel } from "./ui/registry/registryProfilePanel";

function setupMobileSidebarControls(): void {
  const appSidebar = document.getElementById("appSidebar");
  const mobileDialog = document.getElementById("mobileSidebarDialog");
  const sidebarToggle = document.getElementById("sidebarToggle");
  const sidebarClose = document.getElementById("sidebarClose");
  const home = appSidebar?.parentElement;
  const nextSibling = appSidebar?.nextSibling;
  const mobileScreen = window.matchMedia("(max-width: 860px)");
  let returnFocus = false;

  if (
    !appSidebar ||
    !(mobileDialog instanceof HTMLDialogElement) ||
    !(sidebarToggle instanceof HTMLButtonElement) ||
    !home
  )
    return;

  const restoreDesktopSidebar = (): void => {
    if (appSidebar.parentElement !== home) home.insertBefore(appSidebar, nextSibling ?? null);

    appSidebar.dataset.open = "false";
    sidebarToggle.setAttribute("aria-expanded", "false");
  };

  const close = (restoreFocus = true): void => {
    returnFocus = restoreFocus;

    if (mobileDialog.open) mobileDialog.close();
    else restoreDesktopSidebar();
  };

  const open = (): void => {
    if (!mobileScreen.matches || mobileDialog.open) return;

    mobileDialog.append(appSidebar);
    appSidebar.dataset.open = "true";
    mobileDialog.showModal();
    sidebarToggle.setAttribute("aria-expanded", "true");
    sidebarClose?.focus();
  };

  mobileDialog.addEventListener("close", () => {
    restoreDesktopSidebar();

    if (returnFocus) sidebarToggle.focus();

    returnFocus = false;
  });
  mobileDialog.addEventListener("cancel", () => {
    // Native Escape closes the modal and restores focus to its invoker.
    returnFocus = true;
  });

  setupDialogLightDismissFallback(mobileDialog, close);

  appSidebar.addEventListener("click", (event) => {
    const target = event.target;

    if (
      target instanceof Element &&
      target.closest(
        "[data-view], [data-catalog-route], [data-catalog-canonical-value], [data-catalog-sort-value], [data-catalog-access-value], [data-asset-kind-value], .brand-home-link",
      )
    )
      close(false);
  });

  sidebarToggle.addEventListener("click", open);
  sidebarClose?.addEventListener("click", () => close());
  mobileScreen.addEventListener("change", (event) => {
    if (!event.matches && mobileDialog.open) close(false);
  });
}

function setupDialogLightDismissFallback(dialog: HTMLDialogElement, dismiss: () => void): void {
  if ("closedBy" in HTMLDialogElement.prototype) return;

  const outsideDialog = (event: PointerEvent): boolean => {
    const bounds = dialog.getBoundingClientRect();

    return (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    );
  };

  let pressedOutside = false;

  dialog.addEventListener("pointerdown", (event) => {
    pressedOutside = outsideDialog(event);
  });
  dialog.addEventListener("pointerup", (event) => {
    if (pressedOutside && outsideDialog(event)) dismiss();
    pressedOutside = false;
  });
  dialog.addEventListener("pointercancel", () => {
    pressedOutside = false;
  });
}

function optionalShellRoots(sidebarContext: HTMLElement | null, setupCount: HTMLElement | null) {
  return {
    sidebarContext: sidebarContext ?? undefined,
    setupCount: setupCount ?? undefined,
    paletteMount: document.getElementById("commandPaletteMount") ?? undefined,
    componentTypeFilterMount: document.getElementById("componentTypeFilterMount") ?? undefined,
  };
}

async function setupAskAtlas(endpoint: string, shell: ShellController): Promise<void> {
  const generation = await loadedRuntimeGeneration();

  if (!generation) return;

  const { setupAssistantPanel } = await import("./ui/assistant/assistantPanel");

  setupAssistantPanel(endpoint, generation, shell.openCatalogItem);
}

async function bootstrap() {
  try {
    const aside = document.getElementById("aside");
    const contentHeader = document.getElementById("contentHeader");
    const contentBody = document.getElementById("contentBody");
    // SAFETY: The resolved DOM node is created as this control type in the page template; the handler only accesses its documented control members.
    const searchInput = document.getElementById("searchInput") as HTMLInputElement;
    const sidebarContext = document.getElementById("sidebarContext");
    // SAFETY: This browse toolbar host is a required element in the HTML shell.
    const browseToolbar = document.getElementById("browseToolbar") as HTMLElement;

    // SAFETY: This collection label is a required element in the HTML shell.
    const sidebarCollectionCurrent = document.getElementById(
      "sidebarCollectionCurrent",
    ) as HTMLElement;

    const setupCount = document.getElementById("setupCount");
    const tabs = document.querySelectorAll(".primary-nav [data-view]");
    setupMobileSidebarControls();
    setupAppShellPanels();

    if (aside && contentHeader && contentBody && searchInput && tabs.length) {
      contentBody.innerHTML = `
        <div class="empty-state" role="status" aria-live="polite">
          <div class="empty-state-icon">...</div>
          <div>Loading catalog...</div>
        </div>
      `;

      const [loadedData, media] = await Promise.all([loadRegistries(), loadComponentPreviews()]);

      setupRegistryProfilePanel(contentBody);

      const shell = initRegistryExplorer({
        registries: loadedData.registries,
        catalogIndex: loadedData.catalogIndex,
        policy: loadedData.policy,
        mirrorMeta: loadedData.meta,
        mirrorWarnings: loadedData.warnings,
        roots: {
          aside,
          contentHeader,
          contentBody,
          tabs,
          searchInput,
          ...optionalShellRoots(sidebarContext, setupCount),
          browseToolbar,
          sidebarCollectionCurrent,
        },
      });

      attachCatalogLinkPreviews([contentBody, contentHeader], media);
      searchInput.disabled = false;

      const assistantEndpoint = import.meta.env.VITE_ASK_ATLAS_API_URL;

      if (assistantEndpoint) void setupAskAtlas(assistantEndpoint, shell).catch(console.error);
    } else {
      console.error("Registry Explorer: Missing DOM roots");
    }
  } catch (error) {
    console.error("Registry Explorer: Data load failed", error);
    renderCatalogLoadFailure();
  }
}

function renderCatalogLoadFailure(): void {
  const contentBody = document.getElementById("contentBody");

  if (contentBody) {
    contentBody.innerHTML = `
      <div class="empty-state" role="alert">
        <div class="empty-state-icon">!</div>
        <div>Catalog data is unavailable.</div>
        <div>Refresh after the registry data sync completes.</div>
      </div>
    `;
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap);
} else {
  bootstrap();
}
