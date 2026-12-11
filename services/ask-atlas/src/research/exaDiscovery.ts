import type { RawJsonInput } from "#app/registry-explorer/core/jsonInput";
import Exa from "exa-js";
import { z } from "zod";
import { publicHostname, publicWebUrl } from "./publisherUrls.ts";

const discoverRequest = z.strictObject({
  query: z.string().trim().min(1).max(1000),
  publisherHosts: z.array(z.string()).max(5).default([]),
  limit: z.number().int().min(1).max(20).default(10),
});

export interface DiscoveryCandidate {
  title: string;
  sourceUrl: string;
}

interface CandidateSearchClient {
  search(
    query: string,
    options: { contents: false; numResults: number; includeDomains?: string[] },
    request: { signal: AbortSignal },
  ): Promise<{ results: readonly DiscoveryCandidateSource[] }>;
}

interface DiscoveryCandidateSource {
  title?: string | null;
  url: string;
}

export function createExaDiscovery(client: CandidateSearchClient) {
  return async (input: RawJsonInput, signal: AbortSignal): Promise<DiscoveryCandidate[]> => {
    const { query, publisherHosts, limit } = discoverRequest.parse(input);
    const domains = publisherHosts.map(publicHostname);
    signal.throwIfAborted();

    const response = await client.search(
      query,
      { contents: false, numResults: limit, includeDomains: domains.length ? domains : undefined },
      { signal },
    );

    return discoveryCandidates(response.results, domains, limit);
  };
}

function discoveryCandidates(
  results: readonly DiscoveryCandidateSource[],
  domains: string[],
  limit: number,
): DiscoveryCandidate[] {
  const candidates = new Map<string, DiscoveryCandidate>();

  for (const result of results) {
    const source = candidateUrl(result.url, domains);

    if (!source || candidates.has(source.href)) continue;
    candidates.set(source.href, {
      title: result.title?.trim().slice(0, 240) || source.hostname,
      sourceUrl: source.href,
    });

    if (candidates.size === limit) break;
  }

  return [...candidates.values()];
}

function candidateUrl(raw: string, domains: readonly string[]): URL | undefined {
  try {
    const url = publicWebUrl(raw);

    return domains.length === 0 || domains.includes(url.hostname) ? url : undefined;
  } catch {
    return undefined;
  }
}

export function createWebDiscovery(apiKey: string) {
  return createExaDiscovery(new Exa(apiKey));
}
