// LLM Client — calls the server-side /api/llm proxy route.
// The actual Qwen Cloud API call happens server-side so the API key is never exposed to the browser.

const API_ROUTE = "/api/llm";

export interface LLMCallOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: "json_object" | "text";
}

/**
 * Call the LLM via the server-side API route.
 * Returns the text content of the response, or parsed JSON if responseFormat is json_object.
 */
export async function callLLM(
  systemPrompt: string,
  userMessage: string,
  options: LLMCallOptions = {}
): Promise<string> {
  const {
    model,
    temperature,
    maxTokens,
    responseFormat,
  } = options;

  const response = await fetch(API_ROUTE, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemPrompt,
      userMessage,
      model,
      temperature,
      maxTokens,
      responseFormat,
    }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(
      errorData.error || `LLM API returned ${response.status}`
    );
  }

  const data = await response.json();
  if (!data.content) {
    throw new Error("LLM returned empty response");
  }

  return data.content;
}

/**
 * Call the LLM and parse the response as JSON.
 * The system prompt should instruct the model to respond with valid JSON.
 */
export async function callLLMJson<T>(
  systemPrompt: string,
  userMessage: string,
  options: Omit<LLMCallOptions, "responseFormat"> = {}
): Promise<T> {
  const content = await callLLM(systemPrompt, userMessage, {
    ...options,
    responseFormat: "json_object",
  });

  try {
    return JSON.parse(content) as T;
  } catch (err) {
    throw new Error(`Failed to parse LLM response as JSON: ${content.slice(0, 200)}`);
  }
}
