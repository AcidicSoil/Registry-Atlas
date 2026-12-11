import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import ipaddr from "ipaddr.js";
import type { PublisherScope } from "./publisherInput.ts";
import { publicWebUrl, scopedPublisherUrl } from "./publisherUrls.ts";

const maxRedirects = 4;

const maxBytes = 6 * 1024 * 1024;

export interface PublicResponse {
  url: URL;
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

interface ReadPublicOptions {
  signal: AbortSignal;
  publisher?: PublisherScope;
  mode?: "follow" | "manual";
  consumeBytes?: (bytes: number) => void;
}

export type ReadPublicPage = (url: URL, options: ReadPublicOptions) => Promise<PublicResponse>;

function globalAddress(raw: string): boolean {
  const address = ipaddr.process(raw);

  if (address.range() !== "unicast") return false;

  if (address instanceof ipaddr.IPv6) return address.match(ipaddr.IPv6.parse("2000::"), 3);

  return true;
}

async function lookupPublicAddress(host: string, signal: AbortSignal) {
  const addresses = await lookup(host, { all: true });
  signal.throwIfAborted();

  const first = addresses[0];

  if (!first || addresses.some(({ address }) => !globalAddress(address))) {
    throw new Error("Publisher destination must resolve only to public IP addresses");
  }

  return first;
}

async function readBody(
  response: IncomingMessage,
  consumeBytes: ReadPublicOptions["consumeBytes"],
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let received = 0;

  for await (const chunk of response) {
    if (!Buffer.isBuffer(chunk)) throw new Error("Expected a binary HTTP response");
    consumeBytes?.(chunk.length);
    received += chunk.length;

    if (received > maxBytes) throw new Error("Publisher resource exceeds the size limit");
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

async function requestPublicUrl(url: URL, options: ReadPublicOptions): Promise<PublicResponse> {
  const { signal, consumeBytes } = options;
  const address = await lookupPublicAddress(url.hostname, signal);
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;

  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const outbound = request(
      url,
      {
        agent: false,
        signal,
        family: address.family,
        lookup: (_host, _options, done) => done(null, address.address, address.family),
        headers: { "accept-encoding": "identity", "user-agent": "Registry Atlas research" },
      },
      resolve,
    );

    outbound.once("error", reject);
    outbound.end();
  });

  return {
    url,
    status: response.statusCode ?? 502,
    headers: response.headers,
    body: await readBody(response, consumeBytes),
  };
}

function readUrl(raw: string | URL, publisher?: PublisherScope): URL {
  return publisher ? scopedPublisherUrl(raw, publisher) : publicWebUrl(raw);
}

export function redirectLocation(response: PublicResponse): URL | undefined {
  const target = response.headers.location;

  if (![301, 302, 303, 307, 308].includes(response.status) || !target) return undefined;

  return new URL(target, response.url);
}

export const readPublicPage: ReadPublicPage = async (source, options) => {
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(12_000)]);
  let url = readUrl(source, options.publisher);

  for (let index = 0; index <= maxRedirects; index++) {
    const response = await requestPublicUrl(url, { signal, consumeBytes: options.consumeBytes });
    const redirect = redirectLocation(response);

    if (!redirect) return response;

    url = readUrl(redirect, options.publisher);

    if (options.mode === "manual") return response;
  }

  throw new Error("Publisher source exceeded the redirect limit");
};
