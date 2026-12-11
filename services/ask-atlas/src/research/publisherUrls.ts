import { isIP } from "node:net";
import type { PublisherScope } from "./publisherInput.ts";

const hostnamePattern =
  /^(?=.{1,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i;

const reservedDomain = /(?:^|\.)(?:example|home|internal|invalid|lan|local|localhost|onion|test)$/i;

export function publicHostname(raw: string): string {
  const host = raw.toLowerCase().replace(/\.$/, "");

  if (isIP(host) || !hostnamePattern.test(host) || reservedDomain.test(host)) {
    throw new Error("Research requires a public DNS hostname");
  }

  return host;
}

export function publicWebUrl(raw: string | URL): URL {
  const url = new URL(raw);
  const host = publicHostname(url.hostname);

  if (!["http:", "https:"].includes(url.protocol) || url.port || url.username || url.password) {
    throw new Error("Research requires a public HTTP(S) URL without credentials or a custom port");
  }

  url.hostname = host;
  url.hash = "";

  return url;
}

export function scopedPublisherUrl(raw: string | URL, scope: PublisherScope): URL {
  const url = publicWebUrl(raw);
  const hosts = [publicWebUrl(scope.origin).hostname, ...scope.sourceHosts.map(publicHostname)];

  if (!hosts.includes(url.hostname)) {
    throw new Error("Source is outside the publisher's approved hosts");
  }

  return url;
}
