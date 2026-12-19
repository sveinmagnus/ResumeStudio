/**
 * PURE: a curated starting list of open-weight chat models for the local
 * (Docker-managed Ollama) Summarize backend, so the model field is a pick-list
 * instead of a free-text box you have to already know the answer for.
 *
 * Deliberately NOT exhaustive: Ollama's registry has thousands of tags and no
 * public "list everything" API worth shipping against. This is the shortlist
 * that suits the job — summarising one paragraph into one line — ordered by
 * PARAMETER COUNT ascending, because that task does not need a big model and
 * small is the right default. (Download size is shown but isn't the sort key:
 * it isn't monotonic across families, since quantisation differs — qwen2.5:1.5b
 * downloads smaller than llama3.2:1b.) The field stays free-text, so any valid tag
 * (`ollama pull` name) still works; `GET /api/summarize/models` merges in
 * whatever the running instance has actually pulled.
 *
 * `sizeGb` is the approximate DOWNLOAD size of the default quantisation, for
 * setting expectations before a multi-GB pull — rounded, and rendered with a
 * "~". `params` is the parameter count, which is definitional from the tag.
 */

export interface OllamaCatalogEntry {
  /** The `ollama pull` tag. */
  name: string
  /** Parameter count as advertised by the tag (e.g. '3B'). */
  params: string
  /** Approximate download size in GB for the default quantisation. */
  sizeGb: number
  /** Why you'd pick it — one short clause. */
  note?: string
}

export const OLLAMA_CATALOG: readonly OllamaCatalogEntry[] = [
  { name: 'qwen2.5:0.5b', params: '0.5B', sizeGb: 0.4, note: 'smallest — fastest, roughest' },
  { name: 'llama3.2:1b', params: '1B', sizeGb: 1.3 },
  { name: 'qwen2.5:1.5b', params: '1.5B', sizeGb: 1.0 },
  { name: 'gemma2:2b', params: '2B', sizeGb: 1.6 },
  { name: 'llama3.2:3b', params: '3B', sizeGb: 2.0, note: 'good default for summarising' },
  { name: 'qwen2.5:3b', params: '3B', sizeGb: 1.9 },
  { name: 'phi3.5:3.8b', params: '3.8B', sizeGb: 2.2 },
  { name: 'mistral:7b', params: '7B', sizeGb: 4.1 },
  { name: 'qwen2.5:7b', params: '7B', sizeGb: 4.7 },
  { name: 'llama3.1:8b', params: '8B', sizeGb: 4.7, note: 'strongest here — slowest, largest' },
  { name: 'gemma2:9b', params: '9B', sizeGb: 5.4 },
]
