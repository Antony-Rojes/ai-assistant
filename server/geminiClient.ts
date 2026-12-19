import { GoogleGenAI } from "@google/genai";
import * as config from "./config.ts";
import { OCR_PROMPT } from "./prompts.ts";

let client: GoogleGenAI | null = null;

const RETRYABLE_MARKERS = [
  "429",
  "500",
  "502",
  "503",
  "504",
  "UNAVAILABLE",
  "RESOURCE_EXHAUSTED",
  "DEADLINE_EXCEEDED",
];
const EMBED_BATCH = 50;

function getClient(): GoogleGenAI {
  if (!client) {
    const apiKey = process.env.GEMINI_API_KEY || config.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error(
        "GEMINI_API_KEY is missing. Please configure it in Settings > Secrets."
      );
    }
    client = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
  }
  return client;
}

function modelsList(): string[] {
  const list = [config.GEMINI_MODEL];
  if (
    config.GEMINI_FALLBACK_MODEL &&
    !list.includes(config.GEMINI_FALLBACK_MODEL)
  ) {
    list.push(config.GEMINI_FALLBACK_MODEL);
  }
  return list;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetry<T>(
  request: (model: string) => Promise<T>,
  models: string[],
  retriesPerModel = 4
): Promise<T> {
  let lastError = "unknown error";
  for (const model of models) {
    for (let attempt = 0; attempt < retriesPerModel; attempt++) {
      try {
        return await request(model);
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        if (RETRYABLE_MARKERS.some((code) => lastError.includes(code))) {
          const delayMs = Math.min(Math.pow(2, attempt), 16) * 1000 + Math.random() * 500;
          await sleep(delayMs);
          continue;
        }
        if (lastError.includes("404") || lastError.includes("NOT_FOUND")) {
          break;
        }
        throw new Error(`Gemini call failed: ${lastError}`);
      }
    }
  }
  throw new Error(
    `Gemini is busy or unavailable. Last error: ${lastError}`
  );
}

function stripJsonFences(raw: string): string {
  let text = raw.trim();
  text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  return text;
}

async function callInteraction(
  input:
    | string
    | Array<
        | { type: "text"; text: string }
        | { type: "document"; mime_type: string; data: string }
        | { type: "image"; mime_type: string; data: string }
      >,
  jsonMode: boolean
): Promise<string> {
  const ai = getClient();
  const interaction = await withRetry(
    async (model) => {
      return await ai.interactions.create({
        model,
        input,
        store: false,
        ...(jsonMode
          ? {
              response_format: {
                type: "text" as const,
                mime_type: "application/json",
              },
            }
          : {}),
      });
    },
    modelsList()
  );
  return interaction.output_text ?? "";
}

export async function generateJson(prompt: string): Promise<Record<string, any>> {
  const text = stripJsonFences(await callInteraction(prompt, true));
  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
    if (match) {
      return JSON.parse(match[1]);
    }
    throw new Error(`Could not parse JSON from Gemini response: ${text.slice(0, 200)}`);
  }
}

export async function generateText(prompt: string): Promise<string> {
  return await callInteraction(prompt, false);
}

export async function ocrDocumentPdf(pdfBytes: Buffer): Promise<string> {
  const base64 = pdfBytes.toString("base64");
  return await callInteraction(
    [
      {
        type: "document",
        mime_type: "application/pdf",
        data: base64,
      },
      {
        type: "text",
        text: OCR_PROMPT,
      },
    ],
    false
  );
}

export async function embedTexts(
  texts: string[],
  _taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY" = "RETRIEVAL_DOCUMENT"
): Promise<number[][]> {
  const ai = getClient();
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    const batch = texts.slice(i, i + EMBED_BATCH);
    const response = await withRetry(
      async (model) => {
        return await ai.models.embedContent({
          model,
          contents: batch,
        });
      },
      [config.GEMINI_EMBED_MODEL]
    );
    const embeddings = response.embeddings || [];
    for (const emb of embeddings) {
      const values = emb.values || [];
      vectors.push(values.slice(0, config.EMBED_DIMS));
    }
  }
  if (vectors.length !== texts.length) {
    throw new Error("Embedding count does not match the number of texts.");
  }
  return vectors;
}
