// Keep the till's quick keys in step with the product "Quick key" switch (Products → product form / bulk "Favourite").
// A shop that has never arranged quick keys uses products marked favourite directly, so nothing needs writing then.
import * as S from '../../state.js';
import { saveBusiness } from '../../auth/session.js';

export async function syncQuickKeys(changes) { // changes: [{ id, on }]
  const st = S.settings.value;
  const hasPages = Array.isArray(st.quick_key_pages) && st.quick_key_pages.length;
  if (!hasPages && !st.quick_keys?.length) return;
  let pages = hasPages ? st.quick_key_pages.map((p) => ({ ...p, ids: [...(p.ids || [])] })) : [{ id: 'main', name: '', ids: [...st.quick_keys] }];
  let dirty = false;
  for (const { id, on } of changes) {
    const has = pages.some((p) => p.ids.includes(id));
    if (on && !has) { pages[0].ids.push(id); dirty = true; }
    if (!on && has) { pages = pages.map((p) => ({ ...p, ids: p.ids.filter((x) => x !== id) })); dirty = true; }
  }
  if (!dirty) return;
  await saveBusiness({ settings: { quick_key_pages: pages, quick_keys: [...new Set(pages.flatMap((p) => p.ids))] } }, 'settings.quick_keys');
}
