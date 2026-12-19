import { useState, type ReactNode } from 'react'
import { useStore, newId } from '../../store/useStore'
import { useShallow } from 'zustand/react/shallow'
import { useSortedItems } from '../../store/useSortedItems'
import { suggestSkillNames } from '../../lib/skills/skillTaxonomy'
import { DualField } from '../ui/DualField'
import { RichField } from '../ui/RichField'
import { TextField, DateField } from '../ui/Fields'
import { EditorCard, FieldRow } from '../ui/EditorCard'
import { SortableList } from '../ui/SortableList'
import { SortBar } from '../ui/SortBar'
import { SectionIntro } from '../ui/SectionIntro'
import { Autocomplete } from '../ui/Autocomplete'
import { CountryField } from '../ui/CountryField'
import { cardFacts } from '../../lib/editor/cardFacts'
import { SkillTranslationPopover } from './registries/registryFields'
import { TranslationPopover } from '../ui/TranslationPopover'
import { effectiveSkillCategory, categoryNameIndex } from '../../lib/skills/skillCategorize'
import { AssistRun } from '../ui/AssistRun'
import { useAdvisorRun } from '../../store/useAdvisorRun'
import { fieldScope } from '../../store/useAdvisors'
import { KeyPointsPanel } from '../ui/KeyPointsPanel'
import { WritingAssist } from '../ui/WritingAssist'
import { toHighlights } from '../../lib/ai/keyPoints'
import { extractJson, ASSIST_MAX_TOKENS } from '../../lib/ai/llmAssist'
import {
  buildSkillExtractPrompt, validateSkillExtract, resolveSuggestions, registryVocabulary,
  type ExtractionResult, type SkillSuggestion,
} from '../../lib/ai/skillExtract'
import { resolve, fmtRange } from '../../lib/core/locales'
import { DebriefModal } from './DebriefModal'
import { newContact, setPrimaryContact, removeContact } from '../../lib/core/projectContacts'
import type { Project, ProjectContact, ProjectRole, ProjectIndustry, ProjectSkill, Skill, Industry, Role, LocalizedString } from '../../../shared/types'
import { Plus, X, MessageSquareText } from 'lucide-react'

export function ProjectsEditor() {
  const { data, primaryLocale, addItem, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, addItem: s.addItem, updateItem: s.updateItem })))
  const projects = useSortedItems('projects')

  // The open debrief is tracked by ID, not object, so the modal re-reads the
  // live project as answers/applies mutate it.
  const [debriefId, setDebriefId] = useState<string | null>(null)
  const debriefProject = debriefId ? projects.find((p) => p.id === debriefId) ?? null : null

  const addProject = () => {
    const p: Project = {
      id: newId(), resume_id: data.resume!.id, work_experience_id: null,
      customer: {}, customer_anonymized: {}, use_anonymized: false, industries: [],
      description: {}, long_description: {}, highlights: [], roles: [], skills: [],
      start: null, end: null, percent_allocated: null, team_size: null,
      location_country_code: null, external_url: null,
      sort_order: projects.length, starred: false, disabled: false, internal_notes: null,
    }
    addItem('projects', p)
  }

  return (
    <div className="section-pane">
      <SectionIntro>
        Client engagements and deliverables. Link each to an employer, roles,
        skills and industries; star the strongest to feature them as Promoted
        Projects in a view.
      </SectionIntro>
      <SortBar section="projects" />
      <SortableList section="projects" ids={projects.map((p) => p.id)} addLabel="Add project" onAdd={addProject}>
      {projects.map((p) => (
        <EditorCard key={p.id} section="projects" id={p.id}
          title={resolve(p.customer, primaryLocale) || resolve(p.description, primaryLocale)}
          subtitle={[
            resolve(p.description, primaryLocale),
            p.roles.filter((r) => !r.disabled).map((r) => resolve(r.name, primaryLocale)).filter(Boolean).join(', '),
          ].filter(Boolean).join(' · ')}
          meta={fmtRange(p.start, p.end)}
          facts={cardFacts('projects', p as unknown as Record<string, unknown>, primaryLocale)}
          preview={resolve(p.long_description, primaryLocale)}
          starred={p.starred} disabled={p.disabled}>

          {/* A project has more moving parts than any other section, so it is
              the one that gets grouped into the sunken blocks the registries
              already use. Everything that identifies the engagement — who,
              what, when, how much of you — is one block. Dates and allocation
              sit ABOVE the descriptions: four small number fields disappear
              when they're stranded between two walls of prose. */}
          <div className="sub-block">
            <div className="sub-head">The engagement</div>
            <DualField label="Customer" value={p.customer} onChange={(v) => updateItem('projects', p.id, { customer: v })} />
            <DualField label="Project name" value={p.description} onChange={(v) => updateItem('projects', p.id, { description: v })} />
            <FieldRow>
              <DateField label="Start" value={p.start} onChange={(v) => updateItem('projects', p.id, { start: v })} />
              <DateField label="End" value={p.end} onChange={(v) => updateItem('projects', p.id, { end: v })} allowOngoing />
              <TextField label="Allocation %" value={p.percent_allocated?.toString() || ''} type="number"
                onChange={(v) => updateItem('projects', p.id, { percent_allocated: v ? parseInt(v) : null })} />
              <TextField label="Team size" value={p.team_size?.toString() || ''} type="number"
                onChange={(v) => updateItem('projects', p.id, { team_size: v ? parseInt(v) : null })} />
              <CountryField value={p.location_country_code} onChange={(v) => updateItem('projects', p.id, { location_country_code: v })} />
            </FieldRow>
          </div>

          {/* The description sits right under the engagement it describes;
              roles and industries follow it rather than separating the two. */}
          <div className="sub-block">
            <div className="sub-head">Description</div>
            <RichField label="Description" value={p.long_description} onChange={(v) => updateItem('projects', p.id, { long_description: v })} />
            {/* Writes the PRIMARY column only — the model read one locale, so
                filling the other would be a translation nobody asked for. */}
            <WritingAssist
              section="projects" item={p} source={p.long_description} locale={primaryLocale}
              onApply={(html) => updateItem('projects', p.id, {
                long_description: { ...p.long_description, [primaryLocale]: html },
              })}
            />
          </div>

          <div className="sub-block">
            <div className="sub-head">Short description <span className="sub-hint">shown in summary mode</span></div>
            <DualField label="Short description" value={p.short_description ?? {}} onChange={(v) => updateItem('projects', p.id, { short_description: v })} summarizeFrom={p.long_description} summarizeItem={{ section: 'projects', item: p }} placeholder="One concise line shown in summary mode" />
          </div>

          <ProjectRolesEditor project={p} />
          <ProjectIndustriesEditor project={p} />

          <HighlightsEditor project={p} />
          <ProjectSkillsEditor project={p} />

          <div className="sub-block">
            <div className="sub-head">
              Further reading{' '}
              <span className="sub-hint">
                a page a reader can open for more on this engagement — your own case study,
                the client&rsquo;s write-up, a third-party article, or extended project details.
                Shown as a clickable link when a view turns on Links, and never on an anonymized project.
              </span>
            </div>
            <TextField label="Link address (URL)" value={p.external_url || ''} onChange={(v) => updateItem('projects', p.id, { external_url: v })} placeholder="https://…" />
            <DualField label="Link text" value={p.external_url_label ?? {}}
              onChange={(v) => updateItem('projects', p.id, { external_url_label: v })}
              placeholder="e.g. Read the case study — leave blank to show the address" />
          </div>

          <ProjectContactsEditor project={p} />

          {/* The debrief interview — most valuable right after the engagement
              ends (the Overview nudges then), but available any time. */}
          <button className="pj-debrief" onClick={() => setDebriefId(p.id)}>
            <MessageSquareText size={14} /> Debrief this project
          </button>
        </EditorCard>
      ))}
      </SortableList>
      {debriefProject && (
        <DebriefModal project={debriefProject} onClose={() => setDebriefId(null)} />
      )}
      <PaneStyles />
    </div>
  )
}

// ── Highlights (localized bullet list) ──────────────────────────────────────

function HighlightsEditor({ project }: { project: Project }) {
  const { updateItem, primaryLocale } = useStore(useShallow((s) => ({ updateItem: s.updateItem, primaryLocale: s.primaryLocale })))

  const update = (idx: number, value: LocalizedString) => {
    updateItem('projects', project.id, { highlights: project.highlights.map((h, i) => (i === idx ? value : h)) })
  }
  const add = () => updateItem('projects', project.id, { highlights: [...project.highlights, {}] })
  const remove = (idx: number) => updateItem('projects', project.id, { highlights: project.highlights.filter((_, i) => i !== idx) })

  return (
    <div className="sub-block">
      <div className="sub-head">Highlights <span className="sub-hint">key achievements as bullets</span></div>
      {project.highlights.map((h, i) => (
        <div key={i} className="hl-row">
          {/* A DualField, so an empty column gets the same Copy / Draft
              buttons as every other translatable field. */}
          <div className="hl-inputs">
            <DualField compact label={`Highlight ${i + 1}`} value={h} placeholder="Achievement…"
              onChange={(v) => update(i, v)} />
          </div>
          <button className="hl-del" onClick={() => remove(i)} aria-label="Remove highlight" title="Remove highlight"><X size={14} /></button>
        </div>
      ))}
      {/* The suggest button sits BESIDE Add highlight: both add rows to the
          same list, so they belong on one line rather than a stack. Reshapes
          the project's own long description into bullets — drafts land in the
          primary locale; the secondary column is the user's existing
          Copy/Draft-translation job. */}
      <div className="sub-add-row">
        <button className="sub-add" onClick={add}><Plus size={13} /> Add highlight</button>
        <KeyPointsPanel
          section="projects"
          itemId={project.id}
          source={project.long_description}
          locale={primaryLocale}
          style="highlights"
          noun="highlights"
          inline
          onApply={(points) => updateItem('projects', project.id, {
            highlights: [...project.highlights, ...toHighlights(points, primaryLocale)],
          })}
        />
      </div>
    </div>
  )
}

// ── Client contact persons (for using the project as a bid reference) ───────

function ProjectContactsEditor({ project }: { project: Project }) {
  const { updateItem } = useStore(useShallow((s) => ({ updateItem: s.updateItem })))
  const contacts = project.contacts ?? []
  const save = (next: ProjectContact[]) => updateItem('projects', project.id, { contacts: next })
  const patch = (id: string, change: Partial<ProjectContact>) =>
    save(contacts.map((c) => (c.id === id ? { ...c, ...change } : c)))

  return (
    <div className="sub-block">
      <div className="sub-head">
        Contact persons{' '}
        <span className="sub-hint">
          people at the client a bid can name when this project is offered as a reference.
          Exported only when a view turns on Contact persons, and never on an anonymized project.
        </span>
      </div>
      {contacts.map((c, i) => (
        <div key={c.id} className="pc-row" role="group" aria-label={`Contact person ${i + 1}`}>
          <div className="pc-fields">
            <FieldRow>
              <TextField label="Name" value={c.name} onChange={(v) => patch(c.id, { name: v })} />
              <TextField label="Phone" type="tel" value={c.phone ?? ''} onChange={(v) => patch(c.id, { phone: v || null })} />
              <TextField label="Email" type="email" value={c.email ?? ''} onChange={(v) => patch(c.id, { email: v || null })} />
            </FieldRow>
            <DualField compact label="Role" value={c.role} placeholder="e.g. Project owner"
              onChange={(v) => patch(c.id, { role: v })} />
          </div>
          <div className="pc-side">
            <label className="check-row pc-primary">
              <input type="radio" name={`pc-primary-${project.id}`} checked={c.primary}
                onChange={() => save(setPrimaryContact(contacts, c.id))} />
              Primary
            </label>
            <button className="hl-del" onClick={() => save(removeContact(contacts, c.id))}
              aria-label={`Remove contact person ${c.name || i + 1}`} title="Remove contact person"><X size={14} /></button>
          </div>
        </div>
      ))}
      <button className="sub-add" onClick={() => save([...contacts, newContact(contacts)])}>
        <Plus size={13} /> Add contact person
      </button>
    </div>
  )
}

// ── Project industries (multi-link into the shared Industry registry) ────────

/**
 * Links a project to one or MORE industries (shape v4), mirroring the project
 * skills/roles UX: chips for the linked industries (click a chip to edit its
 * dual-language registry name via the shared popover) plus a typeahead to link
 * an existing industry or create a new one. "shared registry" — merge
 * duplicates in the Industry Registry.
 */
function ProjectIndustriesEditor({ project }: { project: Project }) {
  const { data, addItem, updateItem, primaryLocale } = useStore(useShallow((s) => ({ data: s.data, addItem: s.addItem, updateItem: s.updateItem, primaryLocale: s.primaryLocale })))

  const remove = (piId: string) =>
    updateItem('projects', project.id, { industries: project.industries.filter((pi) => pi.id !== piId) })

  const linkExisting = (industryId: string) => {
    if (project.industries.some((pi) => pi.industry_id === industryId)) return
    const ind = data.industries.find((i) => i.id === industryId)
    if (!ind) return
    const pi: ProjectIndustry = { id: newId(), industry_id: ind.id, name: ind.name, sort_order: project.industries.length }
    updateItem('projects', project.id, { industries: [...project.industries, pi] })
  }

  const createAndLink = (text: string) => {
    const ind: Industry = {
      id: newId(), resume_id: data.resume!.id,
      name: { [primaryLocale]: text },
      sort_order: data.industries.length, disabled: false,
    }
    // open:false so creating the industry doesn't collapse this project card.
    addItem('industries', ind, { open: false })
    const pi: ProjectIndustry = { id: newId(), industry_id: ind.id, name: ind.name, sort_order: project.industries.length }
    const current = useStore.getState().data.projects.find((p) => p.id === project.id)
    if (!current) return
    updateItem('projects', project.id, { industries: [...current.industries, pi] })
  }

  return (
    <div className="sub-block">
      <div className="sub-head">Industries <span className="sub-hint">shared registry — click a chip to edit its translation; merge duplicates in the Industry Registry</span></div>
      {/* Search first, chips after it on the same line: a project usually has
          one or two, and a row to themselves wasted height on a small screen. */}
      <div className="pill-row">
        <div className="pill-search">
          <Autocomplete
            options={data.industries
              .filter((i) => !i.disabled && !project.industries.some((pi) => pi.industry_id === i.id))
              .map((i) => ({ id: i.id, label: resolve(i.name, primaryLocale) || '(unnamed industry)' }))}
            onPick={linkExisting}
            onAddNew={createAndLink}
            addLabel="industry"
            placeholder="Add an industry…"
          />
        </div>
        {project.industries.map((pi) => (
          <ProjectIndustryChip key={pi.id} project={project} pi={pi} onRemove={() => remove(pi.id)} />
        ))}
      </div>
    </div>
  )
}

/**
 * A registry-link chip on a project: the linked entry's name, a × to unlink,
 * and a click-to-open translation popover.
 *
 * The skill, role and industry chips were three copies of this — same markup,
 * same open/remove behaviour, differing only in which popover they open. That
 * difference stays with the caller, as `renderPopover`.
 */
function RegistryLinkChip({ label, onRemove, renderPopover }: {
  label: string
  onRemove: () => void
  /** The popover shown while the chip is open, or null for an unlinked chip. */
  renderPopover: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="skill-chip-w">
      <button type="button" className="skill-chip" onClick={() => setOpen((o) => !o)} title="Edit translation">
        <span>{label}</span>
      </button>
      <button type="button" className="skill-chip-x" onClick={(e) => { e.stopPropagation(); onRemove() }} title="Remove from this project">
        <X size={12} />
      </button>
      {open && renderPopover(() => setOpen(false))}
    </div>
  )
}

/**
 * A ProjectIndustry chip. The popover edits the registry Industry name so the
 * change propagates to every reference; for a stale link with no registry
 * entry it edits the project's local snapshot instead.
 */
function ProjectIndustryChip({ project, pi, onRemove }: { project: Project; pi: ProjectIndustry; onRemove: () => void }) {
  const { data, primaryLocale, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, updateItem: s.updateItem })))
  const industry = data.industries.find((i) => i.id === pi.industry_id)
  const label = resolve(industry?.name ?? pi.name, primaryLocale) || '(unnamed industry)'

  const onChangeName = (name: LocalizedString) => {
    if (industry) updateItem('industries', industry.id, { name })
    else updateItem('projects', project.id, { industries: project.industries.map((x) => (x.id === pi.id ? { ...x, name } : x)) })
  }

  return (
    <RegistryLinkChip label={label} onRemove={onRemove} renderPopover={(close) => (
      <TranslationPopover
        title={`Edit “${label}” translation`}
        fieldLabel="Industry name"
        value={industry?.name ?? pi.name}
        footnote={industry ? 'Changes the registry — all references update.' : 'Not linked to the registry.'}
        onClose={close}
        onChange={onChangeName}
      />
    )} />
  )
}

// ── Project roles ────────────────────────────────────────────────────────────

function ProjectRolesEditor({ project }: { project: Project }) {
  const { data, addItem, updateItem, primaryLocale } = useStore(useShallow((s) => ({ data: s.data, addItem: s.addItem, updateItem: s.updateItem, primaryLocale: s.primaryLocale })))

  const remove = (rid: string) => updateItem('projects', project.id, { roles: project.roles.filter((r) => r.id !== rid) })

  // Link an existing registry role. Skips silently if already attached.
  const linkExisting = (roleId: string) => {
    if (project.roles.some((r) => r.role_id === roleId)) return
    const reg = data.roles.find((x) => x.id === roleId)
    if (!reg) return
    // Snapshot the registry name (both languages) so picking fills both fields.
    const role: ProjectRole = { id: newId(), role_id: roleId, name: reg.name, sort_order: project.roles.length, disabled: false }
    updateItem('projects', project.id, { roles: [...project.roles, role] })
  }

  // Create a brand-new registry role from typed text, then attach it — mirrors
  // ProjectSkillsEditor.createAndLink so roles and skills behave identically.
  const createAndLink = (text: string) => {
    const reg: Role = {
      id: newId(), resume_id: data.resume!.id,
      name: { [primaryLocale]: text },
      years_of_experience: 0, years_of_experience_offset: 0,
      starred: false, sort_order: data.roles.length, disabled: false,
    }
    // `open: false` — the default would expand the new role's card and collapse
    // the project card the user is still working in.
    addItem('roles', reg, { open: false })
    const pr: ProjectRole = { id: newId(), role_id: reg.id, name: reg.name, sort_order: project.roles.length, disabled: false }
    const current = useStore.getState().data.projects.find((p) => p.id === project.id)
    if (!current) return
    updateItem('projects', project.id, { roles: [...current.roles, pr] })
  }

  return (
    <div className="sub-block">
      <div className="sub-head">Roles on this project <span className="sub-hint">linked to the role registry — click a chip to edit its translation</span></div>
      <div className="pill-row">
        <div className="pill-search">
          <Autocomplete
            options={data.roles
              .filter((reg) => !reg.disabled && !project.roles.some((pr) => pr.role_id === reg.id))
              .map((reg) => ({ id: reg.id, label: resolve(reg.name, primaryLocale) || '(unnamed role)' }))}
            onPick={linkExisting}
            onAddNew={createAndLink}
            addLabel="role"
            placeholder="Add a role…"
          />
        </div>
        {project.roles.map((r) => (
          <ProjectRoleChip key={r.id} project={project} pr={r} onRemove={() => remove(r.id)} />
        ))}
      </div>
    </div>
  )
}

/**
 * A ProjectRole chip. When linked to a registry Role the popover edits the
 * registry name (propagating everywhere); a legacy free-text role with no
 * registry link edits the project's local snapshot instead.
 */
function ProjectRoleChip({ project, pr, onRemove }: { project: Project; pr: ProjectRole; onRemove: () => void }) {
  const { data, primaryLocale, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, updateItem: s.updateItem })))
  const role = pr.role_id ? data.roles.find((x) => x.id === pr.role_id) : null
  const label = resolve(role?.name ?? pr.name, primaryLocale) || '(unnamed role)'

  const onChangeName = (name: LocalizedString) => {
    if (role) updateItem('roles', role.id, { name })
    else updateItem('projects', project.id, { roles: project.roles.map((r) => (r.id === pr.id ? { ...r, name } : r)) })
  }

  return (
    <RegistryLinkChip label={label} onRemove={onRemove} renderPopover={(close) => (
      <TranslationPopover
        title={`Edit “${label}” translation`}
        fieldLabel="Role name"
        value={role?.name ?? pr.name}
        footnote={role ? 'Changes the registry — all references update.' : 'Free-text role — not linked to the registry.'}
        onClose={close}
        onChange={onChangeName}
      />
    )} />
  )
}

// ── Project skills ───────────────────────────────────────────────────────────

function ProjectSkillsEditor({ project }: { project: Project }) {
  const { data, addItem, updateItem, primaryLocale } = useStore(useShallow((s) => ({ data: s.data, addItem: s.addItem, updateItem: s.updateItem, primaryLocale: s.primaryLocale })))
  const catNamesById = categoryNameIndex(data.skill_categories ?? [], primaryLocale)

  const remove = (sid: string) => updateItem('projects', project.id, { skills: project.skills.filter((s) => s.id !== sid) })

  // Link an existing registry skill to the project. Skips silently if the
  // skill is already attached (same `skill_id` already present).
  const linkExisting = (skillId: string) => {
    if (project.skills.some((s) => s.skill_id === skillId)) return
    const reg = data.skills.find((x) => x.id === skillId)
    if (!reg) return
    const skill: ProjectSkill = {
      id: newId(), skill_id: skillId, name: reg.name,
      duration_in_years: 0, offset_in_years: 0, total_duration_in_years: 0,
      sort_order: project.skills.length,
    }
    updateItem('projects', project.id, { skills: [...project.skills, skill] })
  }

  // Create a brand-new registry skill from typed text, then immediately
  // attach it to this project. Mirrors how CategorySkillChip handles the
  // same flow inside TechCategoriesEditor.
  const createAndLink = (text: string) => {
    const reg: Skill = {
      id: newId(), resume_id: data.resume!.id,
      name: { [primaryLocale]: text },
      category_id: null,
      total_duration_in_years: 0, proficiency: 0,
      is_highlighted: false, created_at: new Date().toISOString(),
    }
    // `open: false` for the same reason as the role case above.
    addItem('skills', reg, { open: false })
    const ps: ProjectSkill = {
      id: newId(), skill_id: reg.id, name: reg.name,
      duration_in_years: 0, offset_in_years: 0, total_duration_in_years: 0,
      sort_order: project.skills.length,
    }
    // Read the current state via the store rather than the stale `project`
    // closure so we don't lose the just-added skill if another mutation
    // races in.
    const current = useStore.getState().data.projects.find((p) => p.id === project.id)
    if (!current) return
    updateItem('projects', project.id, { skills: [...current.skills, ps] })
  }

  return (
    <div className="sub-block">
      <div className="sub-head">Skills used <span className="sub-hint">linked to global registry — click a chip to edit its translation</span></div>
      <div className="skill-chip-list">
        {project.skills.map((s) => (
          <ProjectSkillChip key={s.id} ps={s} onRemove={() => remove(s.id)} />
        ))}
      </div>
      {/* Search and suggest sit on one line: both put skills into the same
          list, and the suggestion is the shortcut for "I can't remember what
          I used". */}
      <div className="sub-add-row">
        <div className="sub-add-grow">
          <Autocomplete
            options={data.skills
              .filter((reg) => !reg.disabled && !project.skills.some((ps) => ps.skill_id === reg.id))
              .map((reg) => ({
                id: reg.id,
                label: resolve(reg.name, primaryLocale) || '(unnamed skill)',
                sublabel: reg.category_id ? effectiveSkillCategory(reg, catNamesById) : undefined,
              }))}
            onPick={linkExisting}
            onAddNew={createAndLink}
            addLabel="skill"
            placeholder="Search or add a skill…"
            suggestExtra={suggestSkillNames(() =>
              useStore.getState().data.skills.map((s) => resolve(s.name, primaryLocale)),
            )}
          />
        </div>
        <SkillSuggestPanel project={project} onLink={linkExisting} onCreate={createAndLink} inline />
      </div>

    </div>
  )
}

/**
 * "Suggest skills from the description" — reads the project's prose and offers
 * the skills it evidences, resolved against the registry (lib/ai/skillExtract.ts).
 *
 * Nothing is written until the user confirms, and the two groups are ticked
 * differently on purpose: linking an EXISTING registry skill is cheap and
 * reversible, so it's pre-ticked; creating a NEW registry entry grows a shared
 * resource every other project sees, so it isn't.
 */
function SkillSuggestPanel({ project, onLink, onCreate, inline = false }: {
  project: Project
  onLink: (skillId: string) => void
  onCreate: (name: string) => void
  /** Beside the skill search field rather than stacked above it. */
  inline?: boolean
}) {
  const { data, primaryLocale } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale })))
  // The run outlives this panel: the card it sits in unmounts the moment you
  // click another project (CLAUDE.md §15 — the same reason the Overview
  // advisors moved here first). The parse re-resolves against the LIVE
  // registry, so a skill linked by hand meanwhile re-reads as already linked.
  const {
    ref, result, parseError, run, resolve: resolveRow, clear,
  } = useAdvisorRun<ExtractionResult>(
    'skills',
    (raw) => {
      const reply = validateSkillExtract(JSON.parse(extractJson(raw)))
      return resolveSuggestions(reply.skills, project, data.skills, primaryLocale, reply.likely)
    },
    fieldScope('projects', project.id),
    `${data.skills.length}:${project.skills.length}`,
  )

  // Enough to work from: prose to read, or the roles and customer the
  // "likely used" half can reason from even before anything is written.
  const hasProse = !!resolve(project.long_description, primaryLocale).trim()
    || !!resolve(project.description, primaryLocale).trim()
    || (project.roles.length > 0 && !!resolve(project.customer, primaryLocale).trim())

  // Existing registry hits start ticked; novel ones don't — growing the shared
  // registry deserves a deliberate click. The user's own ticks override that
  // default and ride with the run, so navigating away doesn't reset them.
  // Inferred ("likely used") rows are never pre-ticked either: they are a
  // guess about the user's own work.
  const isPicked = (s: SkillSuggestion, unticked: boolean) => {
    const mark = run?.resolved[s.label]
    return mark ? mark === 'accepted' : !unticked
  }
  const pickedCount = result
    ? result.existing.filter((s) => isPicked(s, false)).length
      + result.novel.filter((s) => isPicked(s, true)).length
      + result.inferred.filter((s) => isPicked(s, true)).length
    : 0

  const apply = () => {
    if (!result) return
    for (const s of result.existing) if (isPicked(s, false) && s.skillId) onLink(s.skillId)
    for (const s of result.novel) if (isPicked(s, true)) onCreate(s.label)
    for (const s of result.inferred) {
      if (!isPicked(s, true)) continue
      if (s.skillId) onLink(s.skillId)
      else onCreate(s.label)
    }
    clear()
  }

  const row = (s: SkillSuggestion, unticked: boolean, isNew = !s.skillId) => (
    <label key={s.label} className="ss-row">
      <input
        type="checkbox"
        checked={isPicked(s, unticked)}
        onChange={() => resolveRow(s.label, isPicked(s, unticked) ? 'dismissed' : 'accepted')}
      />
      <span className="ss-name">{s.label}</span>
      <span className={`ss-tag ${isNew ? 'ss-new' : ''}`}>{isNew ? 'new registry skill' : 'in registry'}</span>
    </label>
  )

  return (
    <div className={inline ? 'ss-wrap ss-inline' : 'ss-wrap'}>
      <AssistRun
        buildPrompt={() => buildSkillExtractPrompt(project, primaryLocale, registryVocabulary(data.skills, primaryLocale))}
        advisor={ref}
        compact={inline}
        disabled={!hasProse}
        label={inline ? 'Suggest skills' : 'Suggest skills from the description'}
        maxTokens={ASSIST_MAX_TOKENS}
        hasManualPath={false}
      />
      {!hasProse && !run && <p className="ss-hint">Add a description first — there's nothing to read yet.</p>}
      {/* The run succeeded, so nothing else would ever clear an unreadable
          reply — it needs its own way out. */}
      {parseError && (
        <p className="ss-hint ss-err" role="alert">
          The model&rsquo;s reply could not be read: {parseError}{' '}
          <button type="button" className="ss-dismiss" onClick={clear}>Dismiss</button>
        </p>
      )}

      {result && (
        <div className="ss-result">
          {result.existing.length === 0 && result.novel.length === 0 && result.inferred.length === 0 && (
            <p className="ss-hint">Nothing new found — every skill it spotted is already linked.</p>
          )}
          {(result.existing.length > 0 || result.novel.length > 0) && (
            <p className="ss-group">In the description</p>
          )}
          {result.existing.map((s) => row(s, false))}
          {result.novel.map((s) => row(s, true))}
          {result.inferred.length > 0 && (
            <>
              <p className="ss-group">Probably used, not mentioned</p>
              <p className="ss-hint">
                What this kind of project and role usually involves. Tick only what you actually used.
              </p>
              {result.inferred.map((s) => row(s, true))}
            </>
          )}
          {result.alreadyLinked.length > 0 && (
            <p className="ss-hint">Already linked: {result.alreadyLinked.map((s) => s.label).join(', ')}</p>
          )}
          {(result.existing.length > 0 || result.novel.length > 0 || result.inferred.length > 0) && (
            <div className="ss-actions">
              <button className="ss-btn" onClick={clear}>Discard</button>
              <button className="ss-btn ss-primary" onClick={apply} disabled={pickedCount === 0}>
                Add {pickedCount} skill{pickedCount === 1 ? '' : 's'}
              </button>
            </div>
          )}
        </div>
      )}

      <style>{`
        .ss-wrap { display: flex; flex-direction: column; gap: 8px; margin: 10px 0; }
        .ss-hint { font-size: 12px; color: var(--ink-faint); margin: 0; }
        .ss-err { color: var(--err-ink); }
        .ss-dismiss {
          background: none; border: none; padding: 0; font-size: 11.5px;
          font-weight: 600; color: var(--err-ink); text-decoration: underline; cursor: pointer;
        }
        .ss-result {
          display: flex; flex-direction: column; gap: 4px;
          padding: 10px; border: 1px solid var(--line); border-radius: var(--r-sm);
          background: var(--paper-sunken);
        }
        .ss-group {
          margin: 4px 0 0; font-size: 11px; font-weight: 600; letter-spacing: .05em;
          text-transform: uppercase; color: var(--ink-faint);
        }
        .ss-row { display: flex; align-items: center; gap: 8px; font-size: 13px; cursor: pointer; padding: 2px 0; }
        .ss-row input { accent-color: var(--accent); width: 14px; height: 14px; }
        .ss-name { flex: 1; }
        .ss-tag { font-size: 11px; color: var(--ink-faint); text-transform: uppercase; letter-spacing: .04em; }
        .ss-new { color: var(--warn-ink); }
        .ss-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 6px; }
        .ss-btn {
          padding: 5px 11px; font-size: 12.5px; border: 1px solid var(--line-strong);
          border-radius: var(--r-sm); background: var(--paper-raised); cursor: pointer;
        }
        .ss-primary { background: var(--accent); color: #fff; border-color: var(--accent); font-weight: 600; }
        .ss-primary:disabled { opacity: .5; cursor: default; }
      `}</style>
    </div>
  )
}

/**
 * A ProjectSkill chip. Clicking opens a popover with a DualField bound to
 * the GLOBAL registry Skill so editing the translation here updates every
 * other reference too (which is the consultant's natural expectation:
 * "TypeScript" should mean the same thing everywhere). The chip's own
 * snapshot is re-derived from the registry name on every render.
 */
function ProjectSkillChip({ ps, onRemove }: { ps: ProjectSkill; onRemove: () => void }) {
  const { data, primaryLocale, updateItem } = useStore(useShallow((s) => ({ data: s.data, primaryLocale: s.primaryLocale, updateItem: s.updateItem })))
  const skill = data.skills.find((x) => x.id === ps.skill_id)
  const label = resolve(skill?.name ?? ps.name, primaryLocale) || '(unlinked)'

  return (
    <RegistryLinkChip label={label} onRemove={onRemove} renderPopover={(close) => (
      // A dangling link (registry entry deleted) has nothing to edit.
      skill ? (
        <SkillTranslationPopover
          skill={skill}
          onClose={close}
          onChange={(name) => updateItem('skills', skill.id, { name })}
        />
      ) : null
    )} />
  )
}

function PaneStyles() {
  return (
    <style>{`
      /* .section-pane, .editor-block, .sub-block/.sub-head/.sub-hint and the
         .skill-chip-* family are shared across editors and live in
         src/index.css — see the note there. Only this pane's own classes
         belong below. */
      .hl-row { display: flex; gap: 8px; align-items: flex-start; margin-bottom: 7px; }
      .hl-inputs { flex: 1; min-width: 0; }
      .hl-del { width: 30px; height: 34px; display: grid; place-items: center; color: var(--ink-faint); border-radius: var(--r-sm); flex-shrink: 0; }
      .hl-del:hover { background: var(--accent-wash); color: var(--accent); }
      .pc-row { display: flex; gap: 10px; align-items: flex-start; padding: 10px 0; border-top: 1px solid var(--line); }
      .pc-row:first-of-type { border-top: 0; padding-top: 0; }
      .pc-fields { flex: 1; min-width: 0; }
      .pc-side { display: flex; align-items: center; gap: 4px; padding-top: 22px; flex-shrink: 0; }
      .pc-primary { font-size: 13px; margin: 0; }
      .sub-add { display: inline-flex; align-items: center; gap: 5px; padding: 6px 12px; font-size: 13px; font-weight: 600; color: var(--accent); border-radius: var(--r-sm); }
      .sub-add:hover { background: var(--accent-wash); }
      .pj-debrief {
        display: inline-flex; align-items: center; gap: 6px;
        padding: 7px 13px; font-size: 12.5px; font-weight: 600;
        color: var(--accent); border: 1px solid var(--accent); border-radius: var(--r-sm);
        background: var(--paper); transition: background .12s, color .12s;
      }
      .pj-debrief:hover { background: var(--accent-wash); }
      .pill-row { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
      .pill-search { flex: 0 1 25ch; min-width: 0; }
      .pill-search .ac-input { min-width: 0; }
      /* The popover may outgrow the short search box it hangs from. */
      .pill-search .ac-pop { right: auto; min-width: 100%; width: max-content; max-width: min(24rem, 80vw); }
    `}</style>
  )
}
