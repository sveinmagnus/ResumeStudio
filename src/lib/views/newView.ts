/**
 * A new Resume View as the browser creates it — from the view list's "New view" and from the
 * tailoring assist alike, so the two cannot drift apart. The fields that do not depend on the
 * look come from `shared/itemTemplates.ts → newViewBase`, which the server's `create_view` uses
 * too; the default look is added here because only the client holds it.
 */
import { newViewBase } from '../../../shared/itemTemplates'
import type { ResumeView, ViewSection } from '../../../shared/types'
import { DEFAULT_VIEW_FOOTER, DEFAULT_VIEW_HEADER, defaultHeaderFields } from './viewHeader'
import { buildViewSections } from './viewSectionPlan'
import { DEFAULT_VIEW_STYLE } from './viewStyle'

export function newView(
  id: string,
  now: string,
  fields: { name: string; sections?: ViewSection[] } & Partial<Omit<ResumeView, 'id' | 'created_at' | 'updated_at'>>,
): ResumeView {
  return {
    ...newViewBase(id, now),
    sections: buildViewSections(),
    style: { ...DEFAULT_VIEW_STYLE },
    header: { ...DEFAULT_VIEW_HEADER, fields: defaultHeaderFields() },
    footer: { ...DEFAULT_VIEW_FOOTER, copyright_custom: {}, note: {} },
    ...fields,
  }
}
