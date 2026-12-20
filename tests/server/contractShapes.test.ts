import { describe, expect, expectTypeOf, it } from 'vitest'
import type {
  DockerActionResult, DockerRunResult, DockerStatusResult, LlmStatusResponse, RegistryEntryRecord,
} from '../../shared/contracts'
import type { DockerRunResult as ServerDockerRunResult } from '../../server/ai/dockerCli'
import type { LlmInfo } from '../../server/ai/llm'
import type { RegistryEntry as ServerRegistryEntry } from '../../server/persistence/registryDb'

describe('response contracts', () => {
  it('lets the browser read either Docker action result as one shape', () => {
    expectTypeOf<DockerRunResult>().toExtend<DockerActionResult>()
    expectTypeOf<DockerStatusResult>().toExtend<DockerActionResult>()
    const run: DockerRunResult = { ok: false, available: false, message: 'Docker is not available.' }
    const status: DockerStatusResult = { available: true, reachable: true, message: 'Reachable.', models: 2 }
    const read: DockerActionResult[] = [run, status]
    expect(read.map((r) => r.available)).toEqual([false, true])
  })

  it('keeps the server modules on the contract types, not copies of them', () => {
    expectTypeOf<ServerDockerRunResult>().toEqualTypeOf<DockerRunResult>()
    expectTypeOf<LlmInfo>().toEqualTypeOf<LlmStatusResponse>()
    expectTypeOf<ServerRegistryEntry>().toEqualTypeOf<RegistryEntryRecord>()
    const info: LlmInfo = { configured: false, provider: '', model: '', local: false, high_end: false }
    expect(info satisfies LlmStatusResponse).toHaveProperty('high_end', false)
  })
})
