/**
 * The parts editor's drag and the view-wide role list, on small hand-made
 * lists. The same functions over a real section's parts: partGroups.test.ts.
 */
import { describe, it, expect } from 'vitest'
import { assignRoleGroups, groupRowId, moveInGroups, type GroupedEntry } from '../../../src/lib/views/partGroupsEdit'
import type { ResolvedGroup, ResolvedRole } from '../../../src/lib/views/itemParts'
import type { FullGroupId } from '../../../shared/types'

const group = (id: FullGroupId, show = true): ResolvedGroup => ({ id, show, size: 0 })
const entry = (key: string, id: FullGroupId, over: Partial<GroupedEntry> = {}): GroupedEntry =>
  ({ key, group: id, head: id === 'heading', bold: false, italic: false, ...over })
const noBlocks = () => false

describe('dragging a part', () => {
  it('keeps the look the part had when it moves between two groups off the heading', () => {
    const entries = [entry('dates', 'details', { bold: true, italic: false }), entry('notes', 'content')]
    const moved = moveInGroups(entries, [group('details'), group('content')], 'dates', 'notes', noBlocks)!
    expect(moved.entries.find((e) => e.key === 'dates'))
      .toEqual({ key: 'dates', group: 'content', head: false, bold: true, italic: false })
  })

  it('stores nothing when a part of a hidden group is dropped on itself', () => {
    const entries = [entry('name', 'heading'), entry('team', 'details')]
    expect(moveInGroups(entries, [group('heading'), group('details', false)], 'team', 'team', noBlocks)).toBeNull()
  })

  it('turns a hidden first group on when its own first part is dropped at the top of it', () => {
    const entries = [entry('team', 'details'), entry('name', 'heading')]
    const groups = [group('details', false), group('heading')]
    const moved = moveInGroups(entries, groups, 'team', groupRowId('details'), noBlocks)!
    expect(moved.groups).toEqual([group('details'), group('heading')])
    expect(moved.entries).toEqual(entries)
  })
})

describe('the view-wide role list of a summary', () => {
  const role = (name: ResolvedRole['role'], over: Partial<ResolvedRole> = {}): ResolvedRole =>
    ({ role: name, show: true, bold: false, head: false, ...over })
  const groupsOf = (roles: ResolvedRole[]) =>
    Object.fromEntries(assignRoleGroups(roles, 'summary').map((r) => [r.role, r.group]))

  it('keeps the short description beside the facts when line two shows any', () => {
    expect(groupsOf([role('title', { head: true }), role('org'), role('date', { show: false }), role('short')]))
      .toEqual({ title: 'heading', short: 'details', org: 'details', date: 'details' })
  })

  it('gives the short description the Content group when line two shows no facts', () => {
    // The optional facts alone do not count: nearly every section has them off.
    expect(groupsOf([role('title', { head: true }), role('org', { show: false }), role('other'), role('short')]))
      .toEqual({ title: 'heading', short: 'content', org: 'details', other: 'details' })
  })

  it('reads a stored More details as Details, which is all a summary has', () => {
    expect(groupsOf([role('title', { group: 'heading' }), role('org', { group: 'details2' })]))
      .toEqual({ title: 'heading', org: 'details' })
  })
})
