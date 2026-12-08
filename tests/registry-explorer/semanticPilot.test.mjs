import { describe, expect, it } from "vitest";
import { preparePilotRows } from "../../scripts/lib/classification/semantic-pilot.mjs";

const taxonomy = {
  version: "v1",
  roots: [
    {
      id: "foundation",
      label: "Foundation",
      what: "Foundation",
      aliases: [],
      notFor: [],
      examples: [],
      children: [
        {
          id: "foundation/iconography",
          label: "Iconography",
          what: "Icon system guidance",
          aliases: [],
          notFor: ["Individual icons"],
          examples: [],
          children: [],
        },
      ],
    },
  ],
};

const row = (name, item) => ({
  namespace: "@test",
  split: "development",
  item: { name, ...item },
  detailFingerprint: "sha256:detail",
});

describe("semantic pilot inputs", () => {
  it("keeps raw evidence separate and sends only useful functional text", () => {
    const packet = {
      taxonomy,
      records: [
        row("button", {
          title: "Button",
          description: "Triggers an action",
          categories: ["Marketing"],
          sourceUrl: "https://example.com/button",
          kind: "component",
        }),
      ],
    };

    const [result] = preparePilotRows(packet, [0]);

    expect(result.evidence).toEqual({ title: "Button", description: "Triggers an action" });
    expect(result.status).toBe("ready");
    expect(result.source.item.categories).toEqual(["Marketing"]);
    expect(result.source.detailFingerprint).toBe("sha256:detail");
  });

  it("does not infer from an icon rule conflict or absent description", () => {
    const packet = {
      taxonomy,
      records: [
        row("icon", { kind: "icon", description: "An animated icon" }),
        row("unknown", { title: "Unknown" }),
      ],
    };

    const result = preparePilotRows(packet, [0, 1]);

    expect(result.map((entry) => entry.status)).toEqual([
      "taxonomy-conflict",
      "insufficient-evidence",
    ]);
    expect(result[0].legacyCandidate).toBe("foundation/iconography");
    expect(result.every((entry) => entry.evidence === null)).toBe(true);
  });

  it("rejects holdout, duplicates, and out-of-range indices", () => {
    const packet = { taxonomy, records: [row("one", { description: "One" })] };

    expect(() => preparePilotRows(packet, [0, 0])).toThrow(/duplicate/i);
    expect(() => preparePilotRows(packet, [1])).toThrow(/index/i);
    expect(() =>
      preparePilotRows({ ...packet, records: [{ ...packet.records[0], split: "holdout" }] }, [0]),
    ).toThrow(/development/i);
  });
});
