import { isInputObject, isInputString } from "../input-guards.mjs";
import { DEFAULT_CATALOG_SYSTEMONE_ENDPOINT, validateLocalSystemOneEndpoint } from "./endpoint.mjs";

export const SEMANTIC_MEMBERSHIP_POLICY = "registry-atlas.semantic-membership.v2";

export function buildSemanticMembershipQuestions(options) {
  const questions = {
    evidence: {
      type: "noul",
      instructions: "Does `item` describe what the component does?",
      criteria: {
        true: "A description or source excerpt identifies the component's actual functionality.",
        false: "Only a name, publisher label, or generic description is supplied.",
      },
    },
  };

  for (const option of options) {
    if (!isInputString(option.id) || !option.id.trim() || Object.hasOwn(questions, option.id)) {
      throw new Error("Invalid or duplicate membership option");
    }

    questions[option.id] = {
      type: "noul",
      instructions: "Does the functionality described in `item` include " + option.label + "?",
      criteria: {
        true: [option.what, ...option.examples].join(" "),
        false: [
          "The described functionality does not include " + option.label + ".",
          ...option.notFor,
        ].join(" "),
      },
    };
  }

  return questions;
}

function probability(answers, id) {
  const answer = answers?.[id];

  if (
    answer?.type !== "noul" ||
    !Number.isFinite(answer.noul) ||
    answer.noul < 0 ||
    answer.noul > 1
  ) {
    throw new Error("Invalid or missing membership answer: " + id);
  }

  return answer.noul;
}

export async function scoreSemanticMembership({
  evidence,
  options,
  endpoint = DEFAULT_CATALOG_SYSTEMONE_ENDPOINT,
  model = "droid/clef",
  timeoutMs = 30000,
}) {
  if (!evidence || !isInputObject(evidence) || Array.isArray(evidence) || !options?.length) {
    throw new Error("Membership requires item evidence and taxonomy options");
  }

  const target = validateLocalSystemOneEndpoint(endpoint);
  const questions = buildSemanticMembershipQuestions(options);

  const response = await fetch(target, {
    method: "POST",
    headers: { "content-type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({ model, state: { item: evidence }, questions }),
  });

  if (!response.ok)
    throw new Error("System One membership request failed with HTTP " + response.status);
  const body = await response.json();

  if (body.model !== model) throw new Error("System One membership model mismatch");

  return {
    policy: SEMANTIC_MEMBERSHIP_POLICY,
    model: body.model,
    providerModel: body.provider_model ?? null,
    usage: body.usage ?? null,
    evidenceProbability: probability(body.answers, "evidence"),
    scores: Object.fromEntries(options.map(({ id }) => [id, probability(body.answers, id)])),
    status: "needs-review",
  };
}
