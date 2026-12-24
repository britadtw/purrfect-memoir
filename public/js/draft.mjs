// What someone has written stays theirs: switching templates only replaces what they have not touched,
// and unfinished text is kept on this device for a week.

const DRAFT_KEY = "pm_draft";
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isEmpty = (v) => v === "" || (Array.isArray(v) && !v.length);

// The parts of `current` that differ from the template it started from
export function editedParts(current, template) {
  return Object.keys(current).filter((key) => !same(current[key], template[key]));
}

// Gives the values to show after choosing `next`, and which edited parts were left alone
export function switchTemplate(current, template, next) {
  const kept = editedParts(current, template).filter((key) => !isEmpty(current[key]) && !same(current[key], next[key]));
  return { values: { ...next, ...Object.fromEntries(kept.map((key) => [key, current[key]])) }, kept };
}

export function saveDraft(storage, draft, now = Date.now()) {
  try {
    if (draft) storage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, savedAt: now }));
    else storage.removeItem(DRAFT_KEY);
  } catch (_) {
    // Private browsing or a full device: the page works as before, only without a draft
  }
}

export function loadDraft(storage, now = Date.now()) {
  try {
    const draft = JSON.parse(storage.getItem(DRAFT_KEY));
    if (draft?.values && now - draft.savedAt < KEEP_MS) return draft;
    storage.removeItem(DRAFT_KEY);
  } catch (_) {}
  return null;
}
