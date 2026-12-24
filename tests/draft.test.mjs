import test from "node:test";
import assert from "node:assert/strict";
import { editedParts, loadDraft, saveDraft, switchTemplate } from "../public/js/draft.mjs";

const wife = { letter: "給老婆", title: "生日快樂", vouchers: [{ title: "按摩券" }] };
const dad = { letter: "給爸爸", title: "老爸生日快樂", vouchers: [{ title: "洗車券" }] };

test("switching templates replaces only what was not edited", () => {
  assert.deepEqual(switchTemplate(structuredClone(wife), wife, dad), { values: dad, kept: [] });

  const mine = { ...structuredClone(wife), letter: "我自己寫的信" };
  assert.deepEqual(switchTemplate(mine, wife, dad), { values: { ...dad, letter: "我自己寫的信" }, kept: ["letter"] });

  const coupons = { ...structuredClone(wife), vouchers: [{ title: "陪你看海" }] };
  assert.deepEqual(switchTemplate(coupons, wife, dad).kept, ["vouchers"]);

  // An emptied field asks for a new text; text that matches the new template is nothing special
  assert.deepEqual(switchTemplate({ letter: "", title: dad.title, vouchers: [] }, wife, dad), { values: dad, kept: [] });
  assert.deepEqual(editedParts({ ...wife, letter: "" }, wife), ["letter"]);
});

test("a draft lasts a week on this device, and broken storage does no harm", () => {
  const items = new Map();
  const storage = {
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => items.set(k, v),
    removeItem: (k) => items.delete(k)
  };
  const day = 24 * 60 * 60 * 1000;
  saveDraft(storage, { presetId: "dad", values: { letter: "一半" } }, 0);
  assert.equal(loadDraft(storage, 6 * day).values.letter, "一半");
  assert.equal(loadDraft(storage, 7 * day), null);
  assert.equal(items.size, 0);

  saveDraft(storage, { presetId: "dad", values: {} }, 0);
  saveDraft(storage, null);
  assert.equal(items.size, 0);
  for (const odd of ["{", "null", "3", "{}"]) {
    items.set("pm_draft", odd);
    assert.equal(loadDraft(storage), null);
  }
  const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("full"); }, removeItem() { throw new Error("blocked"); } };
  saveDraft(blocked, { values: {} });
  assert.equal(loadDraft(blocked), null);
});
