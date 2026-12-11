import { z } from "zod";

const text = z.string().trim().min(1);

const publisherScope = z.strictObject({
  publisher: text.max(120),
  origin: z.url(),
  sourceHosts: z.array(text.max(253)).max(5).default([]),
});

const evidenceQuery = z.strictObject({
  requirement: text.max(240),
  phrase: text.max(240),
});

const demoCapture = z.strictObject({
  url: z.url(),
  viewport: z.strictObject({
    width: z.number().int().min(240).max(1920),
    height: z.number().int().min(240).max(1920),
  }),
  state: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("initial"), visibleText: text.max(160) }),
    z.strictObject({
      kind: z.literal("files-selected"),
      inputLabel: text.max(160),
      files: z.number().int().min(1).max(3),
      visibleText: text.max(160),
    }),
  ]),
});

export const publisherJob = z
  .strictObject({
    publisher: publisherScope,
    docsUrl: z.url().optional(),
    requirements: z.array(evidenceQuery).max(12).default([]),
    demo: demoCapture.optional(),
  })
  .refine(({ docsUrl, demo }) => docsUrl || demo, "Provide a documentation or demo URL");

export type PublisherJob = z.output<typeof publisherJob>;

export type PublisherScope = PublisherJob["publisher"];

export type DemoCapture = NonNullable<PublisherJob["demo"]>;

export type ResearchResult = {
  publisher: string;
  publisherUrl: string;
  documentation:
    | { status: "available"; sourceUrl: string }
    | { status: "unavailable" | "not-requested" };
  evidence: import("#app/registry-explorer/core/assistant/assistantContracts").AssistantEvidence[];
  capture:
    | {
        status: "available";
        screenshot: import("#app/registry-explorer/core/assistant/assistantContracts").AssistantScreenshot;
      }
    | { status: "unavailable" | "not-requested" };
};
