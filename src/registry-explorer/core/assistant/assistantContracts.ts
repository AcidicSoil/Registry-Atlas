import type { CatalogRoute } from "../routes/catalogRoutes";
import type { CatalogCandidate, CatalogSearchRequest } from "./catalogContracts";

export interface AssistantLimits {
  maxToolCalls: number;
  maxPublisherJobs: number;
  maxDurationMs: number;
}

export interface AssistantTurnRequest {
  conversationId: string;
  turnId: string;
  resultRevision: number;
  catalogGeneration: string;
  route: CatalogRoute;
  message: string;
  limits: AssistantLimits;
}

export interface AssistantSearchIntent {
  catalog: CatalogSearchRequest;
  requirements: readonly string[];
  preferences: readonly string[];
  selectedCandidateIds: readonly string[];
}

export interface WebCandidate {
  kind: "web";
  publisherUrl: string;
  title: string;
  sourceUrl: string;
}

export type AssistantCandidate = CatalogCandidate | WebCandidate;

export interface AssistantEvidence {
  sourceUrl: string;
  sourceType:
    | "catalog"
    | "publisher-docs"
    | "publisher-demo"
    | "registry-interface"
    | "third-party";
  observedAt: string;
  excerpt: string;
  requirement: string;
  status: "supported" | "contradicted" | "unverified";
}

export interface AssistantScreenshot {
  artifactId: string;
  sourceUrl: string;
  viewport: { width: number; height: number };
  state: string;
  capturedAt: string;
}

export interface AssistantResult {
  selectionId: string;
  candidate: AssistantCandidate;
  evidence: readonly AssistantEvidence[];
  screenshots: readonly AssistantScreenshot[];
}

export type AssistantAction =
  | { kind: "open" | "add-to-setup"; selectionId: string; resultRevision: number }
  | { kind: "browse"; browsePath: string };

export type AssistantUpdate = {
  turnId: string;
  sequence: number;
} & (
  | { kind: "text"; text: string }
  | { kind: "result"; resultRevision: number; result: AssistantResult }
  | { kind: "evidence"; selectionId: string; evidence: AssistantEvidence }
  | { kind: "screenshot"; selectionId: string; screenshot: AssistantScreenshot }
  | {
      kind: "progress";
      publisher: string;
      status: "queued" | "running" | "complete" | "unavailable" | "cancelled";
      message: string;
    }
  | { kind: "action"; action: AssistantAction }
  | {
      kind: "terminal";
      status: "complete" | "cancelled" | "timeout" | "budget-exhausted" | "failed";
      message?: string;
    }
);
