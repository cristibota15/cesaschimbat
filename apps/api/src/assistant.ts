import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { ASSISTANT_SYSTEM_PROMPT, type ModelAnswer, type Source } from "@lege/core";
import { z } from "zod";
import type { ApiConfig } from "./config.js";

export const ASSISTANT_MODEL_ID = "claude-opus-5-5";

/** What the model must return; checked again by checkGrounding before anything is shown. */
export const ModelAnswerSchema = z.object({
  status: z.enum(["answered", "insufficient_sources", "out_of_scope"]),
  answer: z.string(),
  citations: z.array(z.object({ source: z.string(), quote: z.string() })),
});

export interface ModelResult {
  /** null when the model declined or its output could not be parsed. */
  answer: ModelAnswer | null;
  stopReason: string | null;
  model: string;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };
}

export interface AnswerModel {
  readonly name: string;
  answer(userPrompt: string): Promise<ModelResult>;
}

export const ANSWER_MODEL = Symbol("ANSWER_MODEL");

export class ModelUnavailableError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "ModelUnavailableError";
  }
}

/** Claude through the Messages API, with structured output. */
export class ClaudeAnswerModel implements AnswerModel {
  readonly name = ASSISTANT_MODEL_ID;
  private readonly client: Anthropic;

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey, timeout: 120_000, maxRetries: 1 });
  }

  async answer(userPrompt: string): Promise<ModelResult> {
    try {
      const msg = await this.client.beta.messages.parse({
        model: ASSISTANT_MODEL_ID,
        max_tokens: 16_000,
        // On a safety decline the API re-runs the request on a fallback model.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium", format: betaZodOutputFormat(ModelAnswerSchema) },
        system: [{ type: "text", text: ASSISTANT_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: userPrompt }],
      });
      const usage = {
        inputTokens: msg.usage.input_tokens,
        outputTokens: msg.usage.output_tokens,
        cacheReadTokens: msg.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: msg.usage.cache_creation_input_tokens ?? 0,
      };
      const usable = msg.stop_reason === "end_turn" || msg.stop_reason === "stop_sequence";
      return { answer: usable ? msg.parsed_output : null, stopReason: msg.stop_reason, model: msg.model, usage };
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError) throw new ModelUnavailableError("Model rate limited", true);
      if (err instanceof Anthropic.InternalServerError) throw new ModelUnavailableError("Model service error", true);
      if (err instanceof Anthropic.APIConnectionError) throw new ModelUnavailableError("Model service unreachable", true);
      if (err instanceof Anthropic.AuthenticationError) throw new ModelUnavailableError("Model credentials rejected", false);
      throw err;
    }
  }
}

/**
 * Deterministic stand-in for end-to-end tests (NODE_ENV=test only): it quotes
 * the first source, or misquotes it when the question contains "CITARE_FALSA".
 */
export class StubAnswerModel implements AnswerModel {
  readonly name = "stub";

  async answer(userPrompt: string): Promise<ModelResult> {
    const usage = { inputTokens: Math.ceil(userPrompt.length / 4), outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 };
    const m = /<source_[0-9a-f]+ id="(S\d+)"[^>]*>\n([\s\S]*?)\n<\/source_/.exec(userPrompt);
    if (!m?.[1] || !m[2]) {
      return { answer: { status: "insufficient_sources", answer: "Sursele găsite nu acoperă întrebarea.", citations: [] }, stopReason: "end_turn", model: "stub", usage };
    }
    const quote = userPrompt.includes("CITARE_FALSA") ? "text care nu apare în sursă" : m[2].slice(0, 60).trim();
    return { answer: { status: "answered", answer: "Răspuns de test [1].", citations: [{ source: m[1], quote }] }, stopReason: "end_turn", model: "stub", usage };
  }
}

export function answerModelFromConfig(config: ApiConfig): AnswerModel | null {
  if (config.ASSISTANT_STUB_MODEL) return new StubAnswerModel();
  return config.ANTHROPIC_API_KEY ? new ClaudeAnswerModel(config.ANTHROPIC_API_KEY) : null;
}

export type { Source };
