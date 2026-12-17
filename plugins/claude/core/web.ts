// One approved web search or page read through Claude Code's own WebSearch or WebFetch tool.
import type { HookCallback, Options } from '@anthropic-ai/claude-agent-sdk';
import type { WebAction, WebSource } from '@plugin-sdk/core';

type Wire = Record<string, unknown>;
const record = (value: unknown): Wire | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Wire : null);

export const WEB_SYSTEM: Record<WebAction['kind'], string> = {
  search: 'Search the web once for the user message with the WebSearch tool, then answer from the results.',
  fetch: 'Fetch the URL in the user message once with the WebFetch tool, then report what the page says.',
};
/** The tool's turn, then the answer turn. */
export const WEB_MAX_TURNS = 2;

/** Pages from the SDK's WebSearchOutput (`results[].content[]`) or WebFetchOutput (`url`); malformed entries are skipped. */
function sourcesOf(kind: WebAction['kind'], response: unknown): WebSource[] {
  const output = record(response);
  if (kind === 'fetch') return typeof output?.url === 'string' && output.url ? [{ url: output.url, title: null }] : [];
  const sources = new Map<string, WebSource>();
  for (const result of Array.isArray(output?.results) ? output.results : []) {
    const hits = record(result)?.content;
    if (!Array.isArray(hits)) continue; // A string entry is the search model's commentary, not a page.
    for (const hit of hits) {
      const page = record(hit);
      if (typeof page?.url !== 'string' || !page.url || sources.has(page.url)) continue;
      sources.set(page.url, { url: page.url, title: typeof page.title === 'string' && page.title ? page.title : null });
    }
  }
  return [...sources.values()];
}

export interface WebBuiltin {
  /** Query options that turn on only the action's tool, once. */
  options: Pick<Options, 'tools' | 'allowedTools' | 'hooks' | 'maxTurns'>;
  /** null until the tool has run and reported its output. */
  sources(): WebSource[] | null;
}

/** The action's one tool. Search may reword the query; fetch must name the approved URL. */
export function webBuiltin(action: WebAction): WebBuiltin {
  const name = action.kind === 'search' ? 'WebSearch' : 'WebFetch';
  let used = false;
  let found: WebSource[] | null = null;
  const deny = (reason: string) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason: reason } });
  const pre: HookCallback = async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {};
    if (input.tool_name !== name) return deny(`Only ${name} is allowed in this call.`);
    if (used) return deny(`${name} already ran in this call.`);
    if (action.kind === 'fetch') {
      const url = record(input.tool_input)?.url;
      if (typeof url !== 'string' || !URL.canParse(url) || new URL(url).href !== action.url) return deny('WebFetch may read only the URL the owner approved.');
    }
    used = true;
    return {};
  };
  const post: HookCallback = async (input) => {
    if (input.hook_event_name === 'PostToolUse' && input.tool_name === name) found = sourcesOf(action.kind, input.tool_response);
    return {};
  };
  return {
    options: { tools: [name], allowedTools: [name], maxTurns: WEB_MAX_TURNS, hooks: { PreToolUse: [{ hooks: [pre] }], PostToolUse: [{ hooks: [post] }] } },
    sources: () => found,
  };
}
