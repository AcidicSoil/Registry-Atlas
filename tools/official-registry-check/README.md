# Isolated official registry check

This is a manual diagnostic tool. It is not called by Atlas's active sync,
does not install registry items, and has no database or runtime writers.

Use the published official SDK, not a custom resolver. A result reports
website HTTP observations, catalog retrieval/coverage, and a requested
sample separately. An HTTP 200 is not proof of a working publisher site.
A retrieved catalog or matching sample is not proof of installability or
permission to replace production data.

Install and test from this directory:

```sh
pnpm --ignore-workspace install --frozen-lockfile --ignore-scripts
pnpm --ignore-workspace test
```

Supply a trusted, publisher-reviewed JSON input:

```json
{
  "registry": {
    "name": "@example",
    "homepage": "https://example.com",
    "url": "https://example.com/r/{style}/{name}.json"
  },
  "source": {
    "namespace": "@example",
    "listedHomepage": "https://example.com",
    "directoryUrl": "https://example.com/r/{style}/{name}.json",
    "evidenceUrl": "https://example.com/docs/installation",
    "catalog": "@example",
    "config": {
      "style": "base-nova",
      "registries": {
        "@example": "https://example.com/r/{style}/{name}.json"
      }
    }
  },
  "previous": [{ "name": "button", "type": "registry:ui" }],
  "sample": { "name": "button", "address": "@example/button" }
}
```

Only use verified public source inputs. Do not supply local files,
credential-bearing URLs, credentials, headers, or internal network addresses.
The verifier does not crawl arbitrary links or provide a network sandbox.
The evidence URL records reviewed provenance, not an automatic proof of
ownership. The source is ignored if the current directory identity differs.

Run one input with a bounded, credential-isolated subprocess (Linux/WSL):

```sh
node_exe=$(node -p 'process.execPath')
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
timeout -k 2s 45s env -i PATH="$PATH" HOME="$scratch" \
  XDG_CONFIG_HOME="$scratch" GH_CONFIG_DIR="$scratch" \
  GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null \
  GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0 GH_PROMPT_DISABLED=1 \
  "$node_exe" run.mjs /absolute/path/to/input.json
```

The SDK may try GitHub authentication after an anonymous failure; this
environment does not provide any credentials. A timed-out process produces
no successful observation. The tool deliberately does not assume universal
pagination, execute publisher build scripts, merge aliases, guess undocumented
styles, or introduce per-registry adapters. Further automatic discovery of
publisher links needs a separately reviewed approach. Existing sync and
cutover policy remain unchanged.

### Malformed catalog evidence

For an identity-bound, explicitly supplied manifest URL rejected by the SDK
with PARSE_ERROR, the verifier may read that index and validate the root and
individual entries using the official schemas. It returns schema-partial,
never coverageCompatible. Rejected entries retain their positions, names,
types and schema issues. The observed source URL, timestamp and SHA-256
identify the index evidence. No missing fields are invented.

Optionally supply previousItemAddresses as a map of prior names to previously
verified HTTP(S) item URLs. Each recorded address is checked through the SDK,
with identity, source-bearing, access and failure outcomes separate from the
index. Unprovided addresses remain not-checked. No endpoint is guessed.
Run with the same credential-isolated subprocess; allow a bounded deadline
appropriate to the number of supplied addresses. Never treat partial evidence
as authorization to remove previous entries or switch production sync.

### Collector-first comparison

The compare command reads a supplied official-directory fixture and observes
the existing collector's current results against the official SDK schema.
It does not change production. Failed refreshes have no component rows;
historical coverage is not a requirement. There is no separate recovery
source list.
