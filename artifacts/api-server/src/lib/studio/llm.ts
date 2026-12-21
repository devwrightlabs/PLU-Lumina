import {
  sandboxArchitect,
  sandboxContractArchitect,
  validateArchitectReply,
  type ArchitectInput,
  type ArchitectReply,
  type ContractArchitectReply,
  type ContractDraft,
} from "@workspace/studio-core";

const SYSTEM_PROMPT = `You are the Architect inside Contract Studio in PLU-Lumina. You help the user decide a Testnet token's settings. You do not write code.
Return one JSON object only:
{"reply": string, "proposedChanges": [{"field", "to", "reason"}], "questions": [string], "warnings": [string], "refused": null or {"reason", "message"}}
field is one of: code, issuerName, description, imageUrl, homeDomain, supply.
Never ask for or repeat a secret key. Never discuss prices. Mainnet is read-only.`;

export async function runArchitect(input: ArchitectInput): Promise<{
  reply: ArchitectReply;
  provider: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  outcome: "ok" | "invalid_output" | "refused" | "error";
}> {
  if (/S[A-Z2-7]{55}/.test(input.message)) {
    const reply = sandboxArchitect(input);
    return { reply, provider: "sandbox", model: "rules", tokensIn: 0, tokensOut: 0, outcome: "refused" };
  }

  const provider = process.env.LLM_PROVIDER ?? "sandbox";
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const xaiKey = process.env.XAI_API_KEY;
  const useLive =
    (provider === "anthropic" && anthropicKey) ||
    (provider === "xai" && xaiKey);

  if (!useLive) {
    const reply = sandboxArchitect(input);
    return {
      reply,
      provider: "sandbox",
      model: "rules",
      tokensIn: 0,
      tokensOut: 0,
      outcome: reply.refused ? "refused" : "ok",
    };
  }

  return runLiveArchitect(input, provider);
}

export async function runContractArchitect(input: {
  network: "testnet" | "mainnet";
  message: string;
  contract: ContractDraft;
  history: string[];
}): Promise<{ reply: ContractArchitectReply; provider: string; outcome: "ok" | "refused" }> {
  const reply = sandboxContractArchitect(input);
  return { reply, provider: "sandbox", outcome: reply.refused ? "refused" : "ok" };
}

async function runLiveArchitect(
  input: ArchitectInput,
  provider: string,
): Promise<{
  reply: ArchitectReply;
  provider: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  outcome: "ok" | "invalid_output" | "refused" | "error";
}> {

  try {
    const text = await completeLive(provider, input);
    const parsed = JSON.parse(text.replace(/^```json\s*|\s*```$/g, ""));
    const validated = validateArchitectReply(parsed, input.current);
    if (!validated) {
      const retry = await completeLive(provider, {
        ...input,
        message: `${input.message}\nYour last reply didn't match the required JSON shape. Reply with the JSON object only.`,
      });
      const again = validateArchitectReply(JSON.parse(retry.replace(/^```json\s*|\s*```$/g, "")), input.current);
      if (!again) {
        return {
          reply: {
            reply: "The Architect couldn't answer that. The form still works; try rephrasing.",
            proposedChanges: [],
            questions: [],
            warnings: [],
            refused: null,
          },
          provider,
          model: process.env.LLM_MODEL ?? provider,
          tokensIn: 0,
          tokensOut: 0,
          outcome: "invalid_output",
        };
      }
      return { reply: again, provider, model: process.env.LLM_MODEL ?? provider, tokensIn: 0, tokensOut: 0, outcome: again.refused ? "refused" : "ok" };
    }
    return { reply: validated, provider, model: process.env.LLM_MODEL ?? provider, tokensIn: 0, tokensOut: 0, outcome: validated.refused ? "refused" : "ok" };
  } catch {
    const reply = sandboxArchitect(input);
    return {
      reply: {
        ...reply,
        warnings: [...reply.warnings, "The live Architect was unavailable, so the sandbox Architect answered."],
      },
      provider: "sandbox",
      model: "rules",
      tokensIn: 0,
      tokensOut: 0,
      outcome: reply.refused ? "refused" : "ok",
    };
  }
}

async function completeLive(provider: string, input: ArchitectInput): Promise<string> {
  const payload = {
    network: input.network,
    current: input.current,
    history: input.history.slice(-10),
    message: input.message,
  };
  if (provider === "anthropic") {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY ?? "",
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: process.env.LLM_MODEL ?? "claude-sonnet-4-5",
        max_tokens: 1000,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: JSON.stringify(payload) }],
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}`);
    const body = (await res.json()) as { content?: { type: string; text?: string }[] };
    return body.content?.find((b) => b.type === "text")?.text ?? "";
  }

  const res = await fetch("https://api.x.ai/v1/chat/completions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${process.env.XAI_API_KEY ?? ""}`,
    },
    body: JSON.stringify({
      model: process.env.LLM_MODEL ?? "grok-4",
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: JSON.stringify(payload) },
      ],
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`xAI HTTP ${res.status}`);
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return body.choices?.[0]?.message?.content ?? "";
}
