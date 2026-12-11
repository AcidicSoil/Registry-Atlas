import { randomUUID } from "node:crypto";
import type { AssistantScreenshot } from "#app/registry-explorer/core/assistant/assistantContracts";
import type { CapturedDemo } from "./chromiumCapture.ts";

const maxArtifacts = 16;

const maxImageBytes = 8 * 1024 * 1024;

const lifetime = 10 * 60_000;

interface ScreenshotArtifact {
  sessionId: string;
  expiresAt: number;
  png: Buffer;
  expiration: NodeJS.Timeout;
}

export function createScreenshotStore(now = Date.now) {
  const artifacts = new Map<string, ScreenshotArtifact>();

  function remove(id: string) {
    const artifact = artifacts.get(id);

    if (artifact) clearTimeout(artifact.expiration);
    artifacts.delete(id);
  }

  return {
    save(sessionId: string, capture: CapturedDemo): AssistantScreenshot {
      if (!sessionId || capture.png.length > maxImageBytes) {
        throw new Error("Screenshot could not be stored");
      }

      const earliest = artifacts.keys().next().value;

      if (artifacts.size >= maxArtifacts && earliest) remove(earliest);

      const artifactId = randomUUID();
      const expiration = setTimeout(() => remove(artifactId), lifetime).unref();
      const { png, ...metadata } = capture;
      artifacts.set(artifactId, { sessionId, expiresAt: now() + lifetime, png, expiration });

      return { artifactId, ...metadata };
    },
    read(sessionId: string, artifactId: string): Buffer | undefined {
      const artifact = artifacts.get(artifactId);

      if (!artifact || artifact.sessionId !== sessionId) return undefined;

      if (artifact.expiresAt > now()) return artifact.png;

      remove(artifactId);

      return undefined;
    },
  };
}

export type ScreenshotStore = ReturnType<typeof createScreenshotStore>;
