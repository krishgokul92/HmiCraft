/**
 * The models of the chat panel and what they cost (11 § 11.7.3): US dollars per million tokens,
 * Anthropic's list prices of November 2026. The panel's amounts are estimates made from these.
 */
import type Anthropic from '@anthropic-ai/sdk';

export interface Price {
  input: number;
  output: number;
  cacheRead: number;
  /** Writing to the cache for five minutes and for an hour. */
  cacheWrite5m: number;
  cacheWrite1h: number;
}

export interface ChatModel {
  id: string;
  name: string;
  note: string;
  price: Price;
}

export const CHAT_MODELS: readonly ChatModel[] = [
  {
    id: 'claude-opus-5-5',
    name: 'Opus 5.5',
    note: 'Best choice for design work',
    price: { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 },
  },
  {
    id: 'claude-sonnet-5-5',
    name: 'Sonnet 5.5',
    note: 'Half the price; good for small changes',
    price: { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 4 },
  },
  {
    id: 'claude-fable-5-2',
    name: 'Fable 5.2',
    note: 'Most capable, twice the price',
    price: { input: 8, output: 40, cacheRead: 0.2, cacheWrite5m: 10, cacheWrite1h: 16 },
  },
];

export const DEFAULT_MODEL = CHAT_MODELS[0]!.id;

/** Models the API may fall back to when one of the above declines. */
const FALLBACK_PRICES: Readonly<Record<string, Price>> = {
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5, cacheWrite5m: 6.25, cacheWrite1h: 10 },
  'claude-opus-4-8': {
    input: 5,
    output: 25,
    cacheRead: 0.5,
    cacheWrite5m: 6.25,
    cacheWrite1h: 10,
  },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite5m: 2.5, cacheWrite1h: 4 },
};

/** The price of a model; the highest known one for a model that is not listed. */
export function priceOf(model: string): Price {
  return (
    CHAT_MODELS.find((m) => m.id === model)?.price ??
    FALLBACK_PRICES[model] ??
    CHAT_MODELS.reduce((a, b) => (b.price.output > a.price.output ? b : a)).price
  );
}

/** "Opus 5.5" for a known model, its id otherwise. */
export function modelName(id: string): string {
  return CHAT_MODELS.find((m) => m.id === id)?.name ?? id;
}

type Usage = Pick<
  Anthropic.Beta.BetaUsage,
  | 'input_tokens'
  | 'output_tokens'
  | 'cache_read_input_tokens'
  | 'cache_creation_input_tokens'
  | 'cache_creation'
>;

function partCost(price: Price, u: Usage): number {
  const written = u.cache_creation_input_tokens ?? 0;
  // Without the split, everything was written for an hour, as the panel asks for.
  const write5m = u.cache_creation?.ephemeral_5m_input_tokens ?? 0;
  const write1h = Math.max(0, written - write5m);
  return (
    (u.input_tokens * price.input +
      u.output_tokens * price.output +
      (u.cache_read_input_tokens ?? 0) * price.cacheRead +
      write5m * price.cacheWrite5m +
      write1h * price.cacheWrite1h) /
    1e6
  );
}

/**
 * What a reply cost, in dollars. A request that also summarized the chat or ran on a second model
 * lists each step in `iterations`; the top-level counts leave the summary out.
 */
export function replyCost(model: string, usage: Partial<Anthropic.Beta.BetaUsage>): number {
  const steps = usage.iterations ?? [];
  if (steps.length > 0)
    return steps.reduce(
      (sum, s) => sum + partCost(priceOf(('model' in s ? s.model : null) ?? model), s),
      0,
    );
  return partCost(priceOf(model), {
    input_tokens: usage.input_tokens ?? 0,
    output_tokens: usage.output_tokens ?? 0,
    cache_read_input_tokens: usage.cache_read_input_tokens ?? 0,
    cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0,
    cache_creation: usage.cache_creation ?? null,
  });
}

/** "$0.42"; amounts below a cent show as "less than $0.01". */
export function money(usd: number): string {
  if (usd <= 0) return '$0.00';
  return usd < 0.01 ? 'less than $0.01' : `$${usd.toFixed(2)}`;
}
