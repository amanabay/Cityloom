// Server-side API route for LLM calls.
// Proxies requests to Qwen Cloud API so the API key stays server-side.
// Called by the browser-side lib/llm/client.ts.

import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";

const QWEN_BASE_URL = "https://dashscope-intl.aliyuncs.com/compatible-mode/v1";
const DEFAULT_MODEL = "qwen-turbo";

let client: OpenAI | null = null;

function getClient(): OpenAI {
  if (!client) {
    const apiKey = process.env.QWEN_API_KEY;
    if (!apiKey || apiKey === "your_qwen_api_key_here") {
      throw new Error(
        "Qwen API key not configured. Set QWEN_API_KEY in .env.local"
      );
    }
    client = new OpenAI({
      apiKey,
      baseURL: QWEN_BASE_URL,
    });
  }
  return client;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      systemPrompt,
      userMessage,
      model = DEFAULT_MODEL,
      temperature = 0.3,
      maxTokens = 4096,
      responseFormat,
    }: {
      systemPrompt: string;
      userMessage: string;
      model?: string;
      temperature?: number;
      maxTokens?: number;
      responseFormat?: "json_object" | "text";
    } = body;

    const llm = getClient();

    const response = await llm.chat.completions.create({
      model,
      temperature,
      max_tokens: maxTokens,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userMessage },
      ],
      response_format:
        responseFormat === "json_object"
          ? { type: "json_object" }
          : undefined,
    });

    const content = response.choices?.[0]?.message?.content;
    if (!content) {
      return NextResponse.json(
        { error: "LLM returned empty response" },
        { status: 500 }
      );
    }

    return NextResponse.json({ content });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "LLM call failed";
    console.error("LLM API route error:", error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
