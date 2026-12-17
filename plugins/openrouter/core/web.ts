// One approved web search or page read through OpenRouter's own server tools.
import { OPENROUTER_API, OPENROUTER_APP_HEADERS, openRouterErrorText, type OpenRouterError, type OpenRouterKeyEntry, type PluginFetch, type WebRequest, type WebResult, type WebSource } from '@plugin-sdk/core';

/** One search or fetch per approved action: the owner approved one, not a loop. */
const WEB_MAX_USES = 1;
// OpenRouter runs these engines itself, so it enforces max_uses; native search ignores it on every provider but Anthropic.
const SEARCH_ENGINE = 'exa';
const FETCH_ENGINE = 'openrouter';
const SYSTEM: Record<WebRequest['action']['kind'], string> = {
  search: 'Search the web once for the user message with the web search tool, then answer from the results.',
  fetch: 'Fetch the URL in the user message once with the web fetch tool, then report what the page says.',
};

interface WebResponse {
  choices?: { finish_reason?: string; message?: { content?: unknown; tool_calls?: unknown[] | null; annotations?: unknown[] | null } }[];
  usage?: { prompt_tokens: number; completion_tokens: number; prompt_tokens_details?: { cached_tokens?: number }; cost?: number;
    /** Server tool calls that ran (OpenRouter's usage tracking); omitted when none did. */
    server_tool_use_details?: { tool_calls_executed?: number } };
  error?: OpenRouterError;
}

const serverTool = (action: WebRequest['action']): object => (action.kind === 'search'
  ? { type: 'openrouter:web_search', parameters: { engine: SEARCH_ENGINE, max_uses: WEB_MAX_USES } }
  : { type: 'openrouter:web_fetch', parameters: { engine: FETCH_ENGINE, max_uses: WEB_MAX_USES, allowed_domains: [new URL(action.url).hostname] } });

/** `url_citation` annotations (OpenRouter's web plugin guide); a malformed entry is skipped, never guessed. */
function sourcesOf(annotations: unknown[] | null | undefined): WebSource[] {
  const sources = new Map<string, WebSource>();
  for (const entry of annotations ?? []) {
    const a = entry as { type?: unknown; url_citation?: { url?: unknown; title?: unknown } } | null;
    const citation = a?.type === 'url_citation' ? a.url_citation : undefined;
    if (typeof citation?.url !== 'string' || !citation.url || sources.has(citation.url)) continue;
    sources.set(citation.url, { url: citation.url, title: typeof citation.title === 'string' && citation.title ? citation.title : null });
  }
  return [...sources.values()];
}

/** One chat completion whose only tool is the action's server tool; the user message is the approved text alone. */
export async function openRouterWeb(net: PluginFetch, key: OpenRouterKeyEntry, model: string, req: WebRequest): Promise<WebResult> {
  const { action } = req;
  const res = await net(`${OPENROUTER_API}/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key.key}`, 'content-type': 'application/json', ...OPENROUTER_APP_HEADERS },
    signal: req.signal ?? null,
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: SYSTEM[action.kind] }, { role: 'user', content: action.kind === 'search' ? action.query : action.url }],
      ...(req.effort ? { reasoning: { effort: req.effort } } : {}),
      tools: [serverTool(action)],
    }),
  });
  const body = (await res.json().catch(() => ({}))) as WebResponse;
  if (!res.ok || body.error || !body.choices) throw new Error(`OpenRouter: ${openRouterErrorText(body.error, res.status, key.label)}`);
  const choice = body.choices[0];
  if (choice?.finish_reason !== 'stop') throw new Error(`OpenRouter web ${action.kind} did not finish.`);
  if (choice.message?.tool_calls?.length) throw new Error('OpenRouter asked for a tool this web call does not offer.');
  if (typeof choice.message?.content !== 'string') throw new Error('OpenRouter returned no web answer.');
  const u = body.usage;
  if (!u?.server_tool_use_details?.tool_calls_executed) throw new Error(`OpenRouter answered without running the web ${action.kind}.`);
  return {
    text: choice.message.content,
    sources: sourcesOf(choice.message.annotations),
    ...(u ? { usage: { inputTokens: u.prompt_tokens, cachedInputTokens: u.prompt_tokens_details?.cached_tokens ?? 0, outputTokens: u.completion_tokens } } : {}),
    ...(u?.cost !== undefined ? { apiCostUsd: u.cost } : {}),
  };
}
