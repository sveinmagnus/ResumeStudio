import { Check, Languages, Upload } from 'lucide-react'
import { useStore } from '../../store/useStore'
import { Link } from '../../lib/core/router'

interface Step {
  key: string
  title: string
  detail: string
  done?: boolean
}

/**
 * The Overview of a resume with nothing in it yet. Counters, completeness and
 * whole-CV advisors all measure content, so on an empty resume they read as
 * twelve zeros and "100% translated"; this says where to begin instead. It
 * gives way to the real Overview as soon as the first item exists.
 */
export function GettingStarted({ urlId }: { urlId?: string }) {
  const currentId = useStore((s) => s.currentResumeId)
  const linkId = urlId ?? currentId ?? ''
  const hasName = useStore((s) => !!s.data.resume?.full_name?.trim())

  const steps: Step[] = [
    {
      key: 'header', title: 'Your name and contact details',
      detail: 'What the top of every exported CV says, and what this resume is called in your list.',
      done: hasName,
    },
    {
      key: 'key_qualifications', title: 'A profile',
      detail: 'A title and a short introduction. You can keep several and pick one per tailored CV.',
    },
    {
      key: 'projects', title: 'Your first project',
      detail: 'Consulting assignments are the heart of the CV — client, role, what you did, the skills it used.',
    },
    {
      key: 'work_experiences', title: 'Your employment history',
      detail: 'Employers and dates. Education, courses and certifications follow the same pattern.',
    },
  ]

  return (
    <section className="gs" aria-labelledby="gs-title">
      <h2 id="gs-title" className="gs-title">Start here</h2>
      <p className="gs-lede">
        This resume is empty. Work through these in any order — everything saves as you type.
      </p>
      <ol className="gs-steps">
        {steps.map((s, i) => (
          <li key={s.key}>
            <Link
              to={{ name: 'editor', id: linkId, section: s.key }}
              className={`gs-step${s.done ? ' gs-done' : ''}`}
              aria-labelledby={`gs-t-${s.key}`}
              aria-describedby={`gs-d-${s.key}`}
            >
              <span className="gs-num" aria-hidden="true">{s.done ? <Check size={14} /> : i + 1}</span>
              <span className="gs-text">
                <strong id={`gs-t-${s.key}`}>{s.title}{s.done && <span className="sr-only">, done</span>}</strong>
                <span id={`gs-d-${s.key}`} className="gs-detail">{s.detail}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
      <p className="gs-aside">
        <Languages size={14} aria-hidden="true" />
        <span>Writing in two languages? Open the language menu at the top and pick the second one under Secondary.</span>
      </p>
      <p className="gs-aside">
        <Upload size={14} aria-hidden="true" />
        <span>
          Already have a CV elsewhere (LinkedIn, CVpartner, Europass, a document)?{' '}
          <Link to="/">Import it from your resume list</Link> instead of retyping it.
        </span>
      </p>

      <style>{`
        .gs { max-width: 680px; }
        .gs-title { font-size: 30px; margin-bottom: 6px; }
        .gs-lede { color: var(--ink-soft); font-size: 14px; margin-bottom: 18px; }
        .gs-steps { list-style: none; display: flex; flex-direction: column; gap: 10px; margin-bottom: 20px; }
        .gs-step {
          display: flex; align-items: flex-start; gap: 14px; padding: 14px 16px;
          border: 1px solid var(--line); border-radius: var(--r-md);
          background: var(--paper-raised); color: inherit; text-decoration: none;
          transition: border-color .13s, background .13s;
        }
        .gs-step:hover { border-color: var(--accent); background: var(--accent-wash); }
        .gs-num {
          display: grid; place-items: center; flex-shrink: 0; width: 28px; height: 28px;
          border-radius: 50%; background: var(--accent); color: #fff;
          font-size: 13px; font-weight: 700;
        }
        .gs-done .gs-num { background: var(--ok-wash); color: var(--ok-ink); }
        .gs-text { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
        .gs-text strong { font-size: 15px; color: var(--ink); }
        .gs-detail { font-size: 13px; color: var(--ink-soft); line-height: 1.45; }
        .gs-aside {
          display: flex; align-items: flex-start; gap: 8px; margin-bottom: 8px;
          font-size: 13px; color: var(--ink-soft); line-height: 1.5;
        }
        .gs-aside svg { flex-shrink: 0; margin-top: 3px; color: var(--accent); }
        .gs-aside a { color: var(--accent); font-weight: 600; }
      `}</style>
    </section>
  )
}
