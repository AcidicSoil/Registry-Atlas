import { describe, expect, it } from "vitest";
import { createExaDiscovery } from "../src/research/exaDiscovery.ts";

describe("Exa discovery", () => {
  it("keeps the explicitly requested publisher hosts and removes duplicate and unusable URLs", async () => {
    const signal = new AbortController().signal;

    const discover = createExaDiscovery({
      async search(query, options, request) {
        expect(query).toBe("file upload");
        expect(options?.includeDomains).toEqual(["fixtures-ui.com"]);
        expect(options?.numResults).toBe(2);
        expect(request?.signal).toBe(signal);

        return {
          results: [
            { id: "1", url: "https://fixtures-ui.com/docs#demo", title: "Upload docs" },
            { id: "2", url: "https://fixtures-ui.com/docs" },
            { id: "3", url: "https://fixtures-ui.com.unrelated-ui.com/docs" },
            { id: "4", url: "http://127.0.0.1/" },
            { id: "5", url: "https://fixtures-ui.com/second" },
          ],
        };
      },
    });

    await expect(
      discover({ query: " file upload ", publisherHosts: ["Fixtures-UI.com."], limit: 2 }, signal),
    ).resolves.toEqual([
      { title: "Upload docs", sourceUrl: "https://fixtures-ui.com/docs" },
      { title: "fixtures-ui.com", sourceUrl: "https://fixtures-ui.com/second" },
    ]);
  });

  it("can discover results across the open web", async () => {
    const discover = createExaDiscovery({
      async search(_, options) {
        expect(options?.includeDomains).toBeUndefined();

        return {
          results: [
            { id: "1", url: "https://fixtures-ui.com/docs" },
            { id: "2", url: "https://unrelated-ui.com/docs" },
          ],
        };
      },
    });

    const results = await discover({ query: "file upload" }, new AbortController().signal);
    expect(results.map(({ sourceUrl }) => sourceUrl)).toEqual([
      "https://fixtures-ui.com/docs",
      "https://unrelated-ui.com/docs",
    ]);
  });
});
