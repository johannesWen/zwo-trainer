import { toast } from '../core.js';
import { t } from '../i18n/index.js';

// A failed write must take precedence over an older draft on disk, even after switching riders.
const pending = new Map();
const key = (id) => 'workout-draft-v1:' + id;

export function loadDraft(id) {
  if (pending.has(id)) {
    toast(t('bDraftError'));
    return structuredClone(pending.get(id));
  }
  try {
    const saved = JSON.parse(localStorage.getItem(key(id)));
    if (typeof saved?.document?.name === 'string' && Array.isArray(saved.document.blocks)) return saved;
  } catch { toast(t('bDraftError')); }
}

export function storeDraft(id, draft) {
  try {
    if (draft) localStorage.setItem(key(id), JSON.stringify(draft));
    else localStorage.removeItem(key(id));
    pending.delete(id);
  } catch {
    if (!pending.has(id)) toast(t('bDraftError'));
    pending.set(id, structuredClone(draft));
  }
}

export function detachDraft(id, draft = loadDraft(id)) {
  if (!draft?.source) return;
  draft.source = null;
  storeDraft(id, draft);
}
