import { createHash } from "node:crypto";
import { isInputObject } from "../input-guards.mjs";

function isRecord(value) {
  return isInputObject(value) && value !== null && !Array.isArray(value);
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);

  if (isRecord(value))
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stable(value[key])]),
    );

  return value;
}

export function catalogArtifactFingerprint(value) {
  return (
    "sha256:" +
    createHash("sha256")
      .update(JSON.stringify(stable(value)))
      .digest("hex")
  );
}
