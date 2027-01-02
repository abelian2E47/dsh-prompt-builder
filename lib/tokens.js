/**
 * Token accounting shared by the host and the UI.
 *
 * gpt-tokenizer implements the same BPE encodings as OpenAI's tiktoken in
 * pure JavaScript. o200k_base is the modern general-purpose encoding
 * (GPT-4o / GPT-4.1 / GPT-5 family), so it is a reasonable, dependency-free
 * baseline for prompt budgeting across providers. The count is an accurate
 * tokenization of the text under that encoding, not a character heuristic;
 * it still does not include provider-specific chat framing or billing rules.
 */
import { countTokens as countO200k } from 'gpt-tokenizer/encoding/o200k_base';

export const TOKENIZER = Object.freeze({
  library: 'gpt-tokenizer',
  encoding: 'o200k_base',
  label: 'o200k_base',
  note: '使用 gpt-tokenizer 的 o200k_base（GPT-4o / GPT-4.1 / GPT-5 通用）BPE 编码逐段计数；与宿主实际模型的分词可能略有差异，也不代表计费 Token。',
});

export function tokenizerInfo() {
  return { ...TOKENIZER };
}

// Special-token literals are ordinary prompt text here; count them through
// the normal BPE path instead of throwing or treating them as control tokens.
const ENCODE_OPTIONS = { disallowedSpecial: new Set() };

const CACHE_LIMIT = 256;
const CACHE_CHAR_LIMIT = 8_000_000;
const cache = new Map();
let cachedChars = 0;

export function clearTokenCache() {
  cache.clear();
  cachedChars = 0;
}

/** Count tokens for plain text; empty or non-string values count as zero. */
export function countTokens(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  const hit = cache.get(text);
  if (hit !== undefined) {
    // Refresh LRU position.
    cache.delete(text);
    cache.set(text, hit);
    return hit;
  }
  const count = countO200k(text, ENCODE_OPTIONS);
  cache.set(text, count);
  cachedChars += text.length;
  while (cache.size > CACHE_LIMIT || cachedChars > CACHE_CHAR_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
    cachedChars -= oldest.length;
  }
  return count;
}
