/**
 * Which ids are marked as unreviewed additions, for the patch shapes the inbox
 * suite (agentInbox.test.ts) does not carry through its own cases.
 */
import { describe, it, expect } from 'vitest'
import { unreviewedIds } from '../../../src/lib/agents/agentAttention'
import type { Changeset } from '../../../src/lib/agents/agentApi'

describe('unreviewedIds', () => {
  it('marks only the item when an agent linked something the registry already had', () => {
    const applied: Changeset = {
      id: 'cs1', resume_id: 'r', token_id: 't', token_name: 'Agent', summary: 's', status: 'applied',
      created_at: '2026-01-01T00:00:00Z', resolved_at: null, resolved_by: null, reviewed_at: null,
      entries: [{
        op: 'link_skill', label: 'Link skill', why: '', cls: 'add', state: 'applied',
        patches: [{ kind: 'add_link', section: 'projects', itemId: 'p1', field: 'skills', link: { id: 'l1', skill_id: 's1' } }],
      }],
    }
    expect(unreviewedIds([applied])).toEqual(new Set(['p1']))
  })
})
