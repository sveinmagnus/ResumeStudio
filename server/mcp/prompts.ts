/**
 * MCP prompt templates: the app's own writing rules, handed to the agent at the
 * start of the four common jobs so an external model works to the same
 * standard the in-app assists hold (CLAUDE.md §15). Pure text.
 */

type Rec = Record<string, unknown>

const RULES = `Rules that always hold in Resume Studio:
- Never invent facts. Every claim must come from the resume itself or from text the user gave you. If something is missing, ask the user instead of filling the gap.
- Never change identity facts (customer, employer, school, titles, dates) unless the user told you the correct value.
- No hedging ("might have", "was possibly involved in"). Three true words beat a padded sentence.
- Plain text only — never HTML or Markdown. Use {"bullets": [...]} for a list.
- Read before you replace: replacing existing text needs the slot's rev from get_items as expect_rev.
- Check list_changesets first. A rejected proposal was the user's decision; do not send it again.
- Keep batches small and coherent, with a one-line summary the user can judge in the inbox.`

export interface PromptDef {
  name: string
  title: string
  description: string
  arguments: Array<{ name: string; description: string; required: boolean }>
  build: (args: Rec) => string
}

const s = (v: unknown) => (typeof v === 'string' ? v.slice(0, 20000) : '')

export const PROMPTS: readonly PromptDef[] = [
  {
    name: 'tailor_for_posting',
    title: 'Tailor a view for a job posting',
    description: 'Create a Resume View that selects the items relevant to a posting, with a short introduction.',
    arguments: [
      { name: 'resume_id', description: 'The resume to tailor.', required: true },
      { name: 'posting', description: 'The job posting text.', required: true },
    ],
    build: (a) => `Tailor resume ${s(a.resume_id)} for the posting below.

1. get_outline, then get_items for projects, work_experiences and key_competencies.
2. Pick the profile and the items that answer the posting. Prefer fewer, stronger items.
3. create_view with sections, include_item_ids, profile_id and a 2-3 sentence introduction drawn ONLY from the resume.
4. Tell the user which requirements of the posting the resume does NOT show evidence for. Do not paper over them.

${RULES}

Posting:
"""
${s(a.posting)}
"""`,
  },
  {
    name: 'add_project_from_notes',
    title: 'Add a project from notes',
    description: 'Turn the user\'s notes about a finished engagement into a project entry.',
    arguments: [
      { name: 'resume_id', description: 'The resume to add to.', required: true },
      { name: 'notes', description: 'The user\'s notes about the project.', required: true },
    ],
    build: (a) => `Add one project to resume ${s(a.resume_id)} from the notes below.

1. search the resume for the customer first — if the project exists, propose filling its empty fields instead of adding a duplicate.
2. get_registry for skills and roles so you reuse the names already there.
3. add_item with customer, project name (description), long_description, short_description, start/end, skills and roles — only what the notes support. Ask the user for anything essential that is missing (dates, customer).

${RULES}

Notes:
"""
${s(a.notes)}
"""`,
  },
  {
    name: 'translate_missing',
    title: 'Fill a missing language',
    description: 'Translate text into the language column that is still empty.',
    arguments: [
      { name: 'resume_id', description: 'The resume.', required: true },
      { name: 'locale', description: 'The language code to fill, e.g. "no".', required: true },
    ],
    build: (a) => `Fill the empty "${s(a.locale)}" slots in resume ${s(a.resume_id)}.

1. get_outline shows empty_prose_slots per language. Work section by section with get_items.
2. For every slot that is empty in "${s(a.locale)}" but filled in another language, set_text a faithful translation. Translate meaning, not words; keep names of customers, products and technologies as written.
3. Use the resume's own existing translations (registries, other items) as your glossary so terms stay consistent.
4. Never replace a slot that already has text.

${RULES}`,
  },
  {
    name: 'write_short_descriptions',
    title: 'Write missing short descriptions',
    description: 'Draft the one-line short descriptions a section is missing.',
    arguments: [
      { name: 'resume_id', description: 'The resume.', required: true },
      { name: 'section', description: 'The section, e.g. "projects".', required: true },
    ],
    build: (a) => `Write the missing short_description for each item in section "${s(a.section)}" of resume ${s(a.resume_id)}.

1. get_items for the section. Only items whose short_description slot is empty.
2. One line, at most ~20 words, from that item's own long description. The heading (customer, employer, title) is printed above the line — do not repeat it.
3. If the long description is empty, skip the item.

${RULES}`,
  },
]

export const SERVER_INSTRUCTIONS = `Resume Studio holds a person's master CV in several languages, plus targeted "views" exported as PDF/Word.

You may ADD to a resume; only the person may REPLACE or REMOVE. Filling an empty text slot, adding an item, a highlight, a skill or a view is an addition. Rewriting existing text, changing names/employers/dates, starring and removing are replacements: they always go to the person's review inbox in the app, however you send them. So propose them freely: unlinking a role or industry, removing or merging entries, deleting or restyling a view are all supported ops. describe_ops has the reference.

${RULES}

Start with list_resumes, then get_outline.`
