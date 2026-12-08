import { findDeterministicKindClassification } from "./classifier.mjs";
import { isInputString } from "../input-guards.mjs";

const text = (value) => (isInputString(value) ? value.trim() : "");

function prepareRow(source, index, taxonomy) {
  const legacy = findDeterministicKindClassification({ item: source.item }, taxonomy);

  if (legacy) {
    return {
      index,
      source,
      evidence: null,
      status: "taxonomy-conflict",
      legacyCandidate: legacy.primary,
    };
  }

  const title = text(source.item.title) || text(source.sourceDetails?.title);
  const description = text(source.item.description) || text(source.sourceDetails?.description);

  if (!description) return { index, source, evidence: null, status: "insufficient-evidence" };

  return { index, source, evidence: { title, description }, status: "ready" };
}

export function preparePilotRows(packet, indices) {
  if (
    !Array.isArray(packet?.records) ||
    packet.records.some((row) => row.split !== "development")
  ) {
    throw new Error("Pilot requires a development-only review packet");
  }

  if (!indices.length || new Set(indices).size !== indices.length) {
    throw new Error("Pilot requires nonempty, nonduplicate indices");
  }

  return indices.map((index) => {
    if (!Number.isSafeInteger(index) || index < 0 || index >= packet.records.length) {
      throw new Error("Invalid pilot record index: " + index);
    }

    return prepareRow(packet.records[index], index, packet.taxonomy);
  });
}
