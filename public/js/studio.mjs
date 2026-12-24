import { THEMES } from "./themes.mjs";
import { createMusicBox } from "./audio-box.mjs";
import { PRESET_ROLES, buildPresetPayload, getTodayDateParts } from "./presets.mjs";
import { editedParts, loadDraft, saveDraft, switchTemplate } from "./draft.mjs";

const state = {
  presetId: "wife",
  themeId: "our-two-cats",
  template: null, // what the chosen template filled in, to tell which parts were edited
  // `file` is kept so it can be uploaded again if the server has already cleared the waiting copy
  photos: [], // { uid, localUrl, file, stagingId, uploading, progress, caption, dateTag }
  video: null, // { localUrl, file, stagingId, uploading, progress, name, caption }
  giftImage: null, // { localUrl, file, stagingId, uploading }
  lastPublished: null, // { slug, manageToken }: the next publish reuses this card's files
  vouchers: []
};

const studioAudio = createMusicBox();
let audioPreviewPlaying = false;

const photoDragState = {
  active: false,
  draggedUid: null,
  targetUid: null,
  placeAfter: false,
  pendingRender: false,
  touchGhost: null,
  touchOffsetY: 0
};

// Compress large photos client-side to Retina 1600px JPEG for snappy mobile loading
async function optimizeImageFile(file) {
  if (!file.type.startsWith("image/") || file.type === "image/gif" || file.size < 450 * 1024) {
    return file;
  }
  return new Promise((resolve) => {
    const img = new Image();
    const objUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      const maxDim = 1600;
      let { width, height } = img;
      if (width <= maxDim && height <= maxDim && file.size < 1.2 * 1024 * 1024) {
        resolve(file);
        return;
      }
      const scale = Math.min(maxDim / width, maxDim / height, 1);
      width = Math.round(width * scale);
      height = Math.round(height * scale);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(file);
            return;
          }
          const baseName = file.name.replace(/\.[^.]+$/, "");
          resolve(new File([blob], `${baseName}.jpg`, { type: "image/jpeg" }));
        },
        "image/jpeg",
        0.86
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve(file);
    };
    img.src = objUrl;
  });
}

// Chunked upload (18MB slices)
async function uploadFileWithProgress(file, onProgress) {
  const CHUNK_SIZE = 18 * 1024 * 1024;
  // Same limit as the server, checked here so nobody uploads for minutes only to be refused
  if (file.size > 500 * 1024 * 1024) throw new Error("檔案超過 500MB 上限");
  if (file.size <= CHUNK_SIZE) {
    return sendSingleUploadSlice(file, file.name, file.type, null, 0, 1, 0, onProgress);
  }

  const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
  const uploadId = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)).replace(/[^a-zA-Z0-9_-]/g, "");
  let lastResponse = null;

  for (let idx = 0; idx < totalChunks; idx++) {
    const start = idx * CHUNK_SIZE;
    const end = Math.min(file.size, start + CHUNK_SIZE);
    const slice = file.slice(start, end, file.type || "application/octet-stream");

    lastResponse = await sendSingleUploadSlice(
      slice,
      file.name,
      file.type,
      uploadId,
      idx,
      totalChunks,
      start,
      (slicePct) => {
        if (onProgress) {
          const overall = Math.round(((idx + slicePct / 100) / totalChunks) * 100);
          onProgress(Math.min(99, overall));
        }
      }
    );
  }

  if (onProgress) onProgress(100);
  return lastResponse;
}

function sendSingleUploadSlice(blob, fileName, mimeType, uploadId, chunkIdx, totalChunks, offset, onSliceProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/uploads");
    xhr.setRequestHeader("X-File-Name", encodeURIComponent(fileName || "media.bin"));
    xhr.setRequestHeader("Content-Type", mimeType || "application/octet-stream");
    if (uploadId && totalChunks > 1) {
      xhr.setRequestHeader("X-Upload-Id", uploadId);
      xhr.setRequestHeader("X-Chunk-Index", String(chunkIdx));
      xhr.setRequestHeader("X-Total-Chunks", String(totalChunks));
      // The browser may resend a chunk by itself after a dropped connection; this says where it belongs
      xhr.setRequestHeader("X-Chunk-Offset", String(offset));
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onSliceProgress) {
        onSliceProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch (err) {
          reject(err);
        }
      } else {
        let reason = "";
        try {
          if (xhr.status !== 500) reason = JSON.parse(xhr.responseText).error;
        } catch (_) {}
        reject(new Error(reason || `上傳失敗 (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error("網路連線中斷，上傳失敗"));
    xhr.send(blob);
  });
}

// A HEIC photo this browser cannot open is converted by the server at full size, so the result is shrunk too.
async function uploadPhoto(original, onProgress) {
  const file = await optimizeImageFile(original);
  const uploaded = await uploadFileWithProgress(file, onProgress);
  if (!uploaded.convertedFromHeic) return { file, uploaded };
  try {
    const jpeg = await (await fetch(uploaded.previewUrl)).blob();
    const small = await optimizeImageFile(new File([jpeg], "photo.jpg", { type: "image/jpeg" }));
    if (small.size < jpeg.size) {
      return { file: small, uploaded: { ...(await uploadFileWithProgress(small)), convertedFromHeic: true } };
    }
  } catch (_) {}
  return { file, uploaded };
}

function collectDraftPayload() {
  const getVal = (id) => document.getElementById(id)?.value ?? "";
  const revealRadio = document.querySelector('input[name="giftRevealStyle"]:checked');

  return {
    presetId: state.presetId || "custom",
    themeId: state.themeId,
    recipientName: getVal("recipientName").trim() || "最親愛的你",
    senderName: getVal("senderName").trim() || "最愛你的人",
    celebrationDate: getVal("celebrationDate").trim() || getTodayDateParts().dotDate,
    headline: getVal("headline").trim(),
    subtitle: getVal("subtitle").trim(),
    musicStyle: getVal("musicStyle") || "music-box",
    candleWishText: getVal("candleWishText").trim(),
    passcodeHint: getVal("passcodeHint").trim(),
    photos: state.photos.map((p) => ({
      url: p.localUrl,
      stagingId: p.stagingId,
      caption: p.caption || "",
      dateTag: p.dateTag || ""
    })),
    video: state.video
      ? {
          url: state.video.localUrl,
          stagingId: state.video.stagingId,
          caption: getVal("videoCaption").trim()
        }
      : null,
    letterBody: getVal("letterBody"),
    letterPs: getVal("letterPs").trim(),
    giftRevealStyle: revealRadio ? revealRadio.value : "unbox",
    mainGift: {
      badgeText: "🎁 BIRTHDAY SURPRISE",
      title: getVal("giftTitle").trim(),
      description: getVal("giftDesc").trim(),
      clueOrUrl: getVal("giftClue").trim(),
      imageUrl: state.giftImage ? state.giftImage.localUrl : "",
      stagingId: state.giftImage ? state.giftImage.stagingId : ""
    },
    vouchers: state.vouchers.map((v) => ({
      icon: v.icon || "",
      title: v.title || "",
      note: v.note || ""
    }))
  };
}

// 0. Quick Role Preset Bar (老婆 / 老公 / 爸爸 / 媽媽 / 朋友)
function renderPresetRoleBar() {
  const bar = document.getElementById("presetRoleBar");
  if (!bar) return;
  bar.innerHTML = "";
  PRESET_ROLES.forEach((role) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `st-preset-chip ${state.presetId === role.id ? "active" : ""}`;
    btn.innerHTML = `<span>${role.icon}</span><span>${role.label}</span>`;
    btn.addEventListener("click", () => applyPresetRole(role.id, { announce: true }));
    bar.appendChild(btn);
  });
}

// Everything a template fills in, and what to call it when it is left alone
const TEMPLATE_PARTS = {
  themeId: "主題",
  musicStyle: "配樂",
  recipientName: "稱呼",
  senderName: "署名",
  celebrationDate: "日期",
  headline: "主標題",
  subtitle: "副標題",
  candleWishText: "蠟燭祝福",
  letterBody: "信",
  letterPs: "悄悄話",
  giftRevealStyle: "拆禮物方式",
  giftTitle: "禮物名稱",
  giftClue: "禮物線索",
  giftDesc: "禮物說明",
  vouchers: "兌換券",
  foreverCode: "永久保存密語"
};
const NOT_FIELDS = new Set(["themeId", "giftRevealStyle", "vouchers"]);

function templateValues(roleId) {
  const { foreverCode, payload } = buildPresetPayload(roleId, { now: new Date(), includeDemoPhotos: false });
  const { title: giftTitle, clueOrUrl: giftClue, description: giftDesc } = payload.mainGift;
  const all = { ...payload, giftTitle, giftClue, giftDesc, foreverCode };
  return Object.fromEntries(Object.keys(TEMPLATE_PARTS).map((key) => [key, all[key] ?? ""]));
}

function readParts() {
  return Object.fromEntries(
    Object.keys(TEMPLATE_PARTS).map((key) => {
      if (key === "themeId") return [key, state.themeId];
      if (key === "vouchers") return [key, state.vouchers.map((v) => ({ ...v }))];
      if (key === "giftRevealStyle") return [key, document.querySelector('input[name="giftRevealStyle"]:checked')?.value ?? ""];
      return [key, document.getElementById(key).value];
    })
  );
}

function showParts(values) {
  state.themeId = values.themeId;
  state.vouchers = values.vouchers.map((v) => ({ ...v }));
  const radio = document.querySelector(`input[name="giftRevealStyle"][value="${values.giftRevealStyle}"]`);
  if (radio) radio.checked = true;
  for (const key of Object.keys(TEMPLATE_PARTS)) {
    if (!NOT_FIELDS.has(key)) document.getElementById(key).value = values[key];
  }
  renderPresetRoleBar();
  renderThemePicker();
  renderVouchers();
}

function applyPresetRole(roleId, { announce = false, replaceAll = false } = {}) {
  const next = templateValues(roleId);
  const { values, kept } = replaceAll ? { values: next, kept: [] } : switchTemplate(readParts(), state.template, next);
  state.presetId = roleId;
  state.template = next;
  showParts(values);
  if (!announce) return;

  const hintEl = document.getElementById("presetAppliedHint");
  hintEl.textContent = `✅ 已套用「${PRESET_ROLES.find((r) => r.id === roleId).label}」範本（可自由修改）`;
  if (kept.length) {
    hintEl.textContent += `，你改過的${kept.map((key) => TEMPLATE_PARTS[key]).join("、")}沒有動。`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "st-link-btn";
    btn.textContent = "也換成範本";
    btn.addEventListener("click", () => {
      if (confirm("你改過的內容會換成範本，確定要換嗎？")) applyPresetRole(roleId, { announce: true, replaceAll: true });
    });
    hintEl.append(btn);
  }
  keepDraft();
}

// Unfinished text stays on this device. Photos and videos are too big for that, and the password is left out.
const DRAFT_ONLY = ["videoCaption", "passcodeHint"];

let draftTimer = 0;

function keepDraft() {
  clearTimeout(draftTimer);
  draftTimer = 0;
  const parts = readParts();
  const values = Object.fromEntries(editedParts(parts, state.template).map((key) => [key, parts[key]]));
  for (const id of DRAFT_ONLY) if (document.getElementById(id).value) values[id] = document.getElementById(id).value;
  const hasFiles = Boolean(state.photos.length || state.video || state.giftImage);
  saveDraft(localStorage, Object.keys(values).length ? { presetId: state.presetId, values, hasFiles } : null);
}

function restoreDraft() {
  const draft = loadDraft(localStorage);
  if (!draft || !PRESET_ROLES.some((r) => r.id === draft.presetId)) return;
  state.presetId = draft.presetId;
  state.template = templateValues(draft.presetId);
  showParts({ ...state.template, ...draft.values });
  for (const id of DRAFT_ONLY) document.getElementById(id).value = draft.values[id] ?? "";
  document.getElementById("draftNoticeFiles").hidden = !draft.hasFiles;
  document.getElementById("draftNotice").hidden = false;
}

// 1. Render Theme Picker
function renderThemePicker() {
  const grid = document.getElementById("themePickerGrid");
  grid.innerHTML = "";
  Object.values(THEMES).forEach((t) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `st-theme-option ${state.themeId === t.id ? "active" : ""}`;
    btn.innerHTML = `
      <img class="st-theme-thumb" src="${t.assets.hero.replace(/\.jpg$/, ".webp")}" alt="${t.name}" loading="lazy" />
      <div class="st-theme-meta">
        <div style="font-size:11px;color:var(--st-accent);font-weight:700;">${t.badge}</div>
        <div class="st-theme-name">${t.name}</div>
        <div class="st-theme-sub">${t.subtitle}</div>
      </div>
    `;
    btn.addEventListener("click", () => {
      state.themeId = t.id;
      renderThemePicker();
      renderVouchers(); // icon placeholders follow the theme's motif
      keepDraft();
    });
    grid.appendChild(btn);
  });
}

// 2. Render Photos List & Drag-and-Drop Sorting
function computePhotoInsertIndex(fromIdx, targetIdx, placeAfter) {
  if (fromIdx === -1 || targetIdx === -1) return -1;
  let insertIdx = placeAfter ? targetIdx + 1 : targetIdx;
  if (fromIdx < insertIdx) insertIdx -= 1;
  return insertIdx;
}

function reorderPhotoByUid(draggedUid, targetUid, placeAfter) {
  if (!draggedUid || !targetUid || draggedUid === targetUid) return false;
  const fromIdx = state.photos.findIndex((item) => item.uid === draggedUid);
  const targetIdx = state.photos.findIndex((item) => item.uid === targetUid);
  const insertIdx = computePhotoInsertIndex(fromIdx, targetIdx, placeAfter);
  if (insertIdx === -1 || insertIdx === fromIdx) return false;

  const [moved] = state.photos.splice(fromIdx, 1);
  state.photos.splice(insertIdx, 0, moved);
  return true;
}

function clearPhotoDropIndicators() {
  document.querySelectorAll("#photoList .st-photo-item").forEach((el) => {
    el.classList.remove("drag-over-before", "drag-over-after");
  });
}

function resetPhotoDragState({ rerender = false } = {}) {
  if (photoDragState.touchGhost) {
    photoDragState.touchGhost.remove();
    photoDragState.touchGhost = null;
  }
  document.querySelectorAll("#photoList .st-photo-item").forEach((el) => {
    el.classList.remove("is-dragging", "drag-over-before", "drag-over-after");
  });
  const shouldRender = rerender || photoDragState.pendingRender;
  photoDragState.active = false;
  photoDragState.draggedUid = null;
  photoDragState.targetUid = null;
  photoDragState.placeAfter = false;
  photoDragState.pendingRender = false;
  if (shouldRender) {
    renderPhotoList();
  }
}

function updatePhotoDropTargetFromY(clientY) {
  const rows = Array.from(document.querySelectorAll("#photoList .st-photo-item"));
  if (!rows.length) return;

  let bestRow = null;
  let placeAfter = false;

  for (const row of rows) {
    const rect = row.getBoundingClientRect();
    if (clientY <= rect.bottom) {
      bestRow = row;
      placeAfter = clientY >= rect.top + rect.height / 2;
      break;
    }
  }
  if (!bestRow) {
    bestRow = rows[rows.length - 1];
    placeAfter = true;
  }

  clearPhotoDropIndicators();
  const targetUid = bestRow.dataset.uid;
  if (!targetUid || targetUid === photoDragState.draggedUid) {
    photoDragState.targetUid = null;
    return;
  }

  const fromIdx = state.photos.findIndex((item) => item.uid === photoDragState.draggedUid);
  const targetIdx = state.photos.findIndex((item) => item.uid === targetUid);
  const insertIdx = computePhotoInsertIndex(fromIdx, targetIdx, placeAfter);
  if (insertIdx === -1 || insertIdx === fromIdx) {
    photoDragState.targetUid = null;
    return;
  }

  photoDragState.targetUid = targetUid;
  photoDragState.placeAfter = placeAfter;
  bestRow.classList.add(placeAfter ? "drag-over-after" : "drag-over-before");
}

function updatePhotoProgressUI(uid, pct) {
  const row = document.querySelector(`#photoList .st-photo-item[data-uid="${uid}"]`);
  const fill = row?.querySelector(".st-progress-fill");
  if (fill) {
    fill.style.width = `${pct}%`;
  } else if (!photoDragState.active) {
    renderPhotoList();
  }
}

function setupPhotoListDragContainer() {
  const listEl = document.getElementById("photoList");
  if (!listEl) return;

  listEl.addEventListener("dragover", (e) => {
    if (!photoDragState.active || !photoDragState.draggedUid) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    updatePhotoDropTargetFromY(e.clientY);
  });

  listEl.addEventListener("dragleave", (e) => {
    if (!photoDragState.active) return;
    if (!listEl.contains(e.relatedTarget)) {
      clearPhotoDropIndicators();
      photoDragState.targetUid = null;
    }
  });

  listEl.addEventListener("drop", (e) => {
    if (!photoDragState.active || !photoDragState.draggedUid) return;
    e.preventDefault();
    e.stopPropagation();
    if (!photoDragState.targetUid) {
      if (e.clientY > 0) {
        updatePhotoDropTargetFromY(e.clientY);
      } else {
        const fallbackRow = e.target.closest?.(".st-photo-item");
        if (fallbackRow?.dataset?.uid && fallbackRow.dataset.uid !== photoDragState.draggedUid) {
          photoDragState.targetUid = fallbackRow.dataset.uid;
          photoDragState.placeAfter = false;
        }
      }
    }
    const moved = reorderPhotoByUid(
      photoDragState.draggedUid,
      photoDragState.targetUid,
      photoDragState.placeAfter
    );
    resetPhotoDragState({ rerender: moved });
  });
}

function renderPhotoList() {
  if (photoDragState.active) {
    photoDragState.pendingRender = true;
    return;
  }

  const listEl = document.getElementById("photoList");
  const sortHintEl = document.getElementById("photoSortHint");
  const isSortable = state.photos.length > 1;
  if (sortHintEl) {
    sortHintEl.style.display = isSortable ? "block" : "none";
  }

  listEl.innerHTML = "";
  state.photos.forEach((p, idx) => {
    const row = document.createElement("div");
    row.className = `st-photo-item${isSortable ? " is-sortable" : ""}`;
    row.dataset.uid = p.uid;
    row.draggable = isSortable;
    row.innerHTML = `
      <div class="st-photo-drag-handle${isSortable ? "" : " is-disabled"}" title="${isSortable ? "拖拉調整照片順序" : "新增多張照片後可拖拉排序"}" aria-label="拖拉調整順序">
        <svg width="14" height="18" viewBox="0 0 14 18" fill="currentColor" aria-hidden="true">
          <circle cx="4" cy="3.5" r="1.5"></circle>
          <circle cx="10" cy="3.5" r="1.5"></circle>
          <circle cx="4" cy="9" r="1.5"></circle>
          <circle cx="10" cy="9" r="1.5"></circle>
          <circle cx="4" cy="14.5" r="1.5"></circle>
          <circle cx="10" cy="14.5" r="1.5"></circle>
        </svg>
      </div>
      <img src="${p.localUrl}" alt="Photo ${idx + 1}" draggable="false" />
      <div class="st-photo-fields">
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <input type="text" class="st-input photo-cap-input" placeholder="照片小註解（選填）" value="${(p.caption || "").replace(/"/g, "&quot;")}" style="padding:7px 10px;font-size:13px;flex:1;min-width:min(160px,100%);" />
          <input type="text" class="st-input photo-date-input" placeholder="日期標籤" value="${(p.dateTag || "").replace(/"/g, "&quot;")}" style="padding:7px 10px;font-size:12px;width:110px;" />
        </div>
        ${
          p.uploading
            ? `<div class="st-progress-bar"><div class="st-progress-fill" style="width:${p.progress}%;"></div></div>`
            : `<div style="font-size:11px;color:var(--st-muted);margin-top:4px;">✅ 拍立得 #${idx + 1}</div>`
        }
      </div>
      <div class="st-photo-actions">
        ${
          isSortable
            ? `<div class="st-photo-order-btns">
                ${idx > 0 ? `<button type="button" class="st-btn move-up" title="往前移" aria-label="往前移">↑</button>` : ""}
                ${idx < state.photos.length - 1 ? `<button type="button" class="st-btn move-down" title="往後移" aria-label="往後移">↓</button>` : ""}
              </div>`
            : ""
        }
        <button type="button" class="st-btn remove-photo" title="移除照片" aria-label="移除照片">✕</button>
      </div>
    `;

    // Prevent inputs/buttons from triggering row drag so text selection & clicks remain smooth
    row.addEventListener("pointerdown", (e) => {
      if (!isSortable) return;
      row.draggable = !e.target.closest("input, textarea, button");
    });
    row.addEventListener("pointerup", () => {
      row.draggable = isSortable;
    });
    row.addEventListener("pointerleave", () => {
      if (!photoDragState.active) row.draggable = isSortable;
    });

    // Desktop HTML5 Drag-and-Drop
    row.addEventListener("dragstart", (e) => {
      if (!isSortable || e.target.closest("input, textarea, button")) {
        e.preventDefault();
        return;
      }
      photoDragState.active = true;
      photoDragState.draggedUid = p.uid;
      photoDragState.targetUid = null;
      photoDragState.placeAfter = false;
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", p.uid);
      }
      requestAnimationFrame(() => {
        row.classList.add("is-dragging");
      });
    });

    row.addEventListener("dragend", () => {
      row.draggable = isSortable;
      resetPhotoDragState();
    });

    // Mobile / Touch Drag-and-Drop via drag handle
    const handle = row.querySelector(".st-photo-drag-handle");
    if (handle && isSortable) {
      handle.addEventListener(
        "touchstart",
        (e) => {
          if (e.touches.length !== 1) return;
          e.preventDefault();
          const touch = e.touches[0];
          const rect = row.getBoundingClientRect();

          photoDragState.active = true;
          photoDragState.draggedUid = p.uid;
          photoDragState.targetUid = null;
          photoDragState.placeAfter = false;
          photoDragState.touchOffsetY = touch.clientY - rect.top;

          const ghost = row.cloneNode(true);
          ghost.classList.add("st-photo-touch-ghost");
          ghost.style.left = `${rect.left}px`;
          ghost.style.top = `${rect.top}px`;
          ghost.style.width = `${rect.width}px`;
          document.body.appendChild(ghost);
          photoDragState.touchGhost = ghost;

          row.classList.add("is-dragging");
        },
        { passive: false }
      );

      handle.addEventListener(
        "touchmove",
        (e) => {
          if (!photoDragState.active || photoDragState.draggedUid !== p.uid || !e.touches.length) return;
          e.preventDefault();
          const touch = e.touches[0];
          if (photoDragState.touchGhost) {
            photoDragState.touchGhost.style.top = `${touch.clientY - photoDragState.touchOffsetY}px`;
          }
          if (touch.clientY < 64) {
            window.scrollBy(0, -10);
          } else if (touch.clientY > window.innerHeight - 64) {
            window.scrollBy(0, 10);
          }
          updatePhotoDropTargetFromY(touch.clientY);
        },
        { passive: false }
      );

      const finishTouchDrag = (commit) => {
        if (!photoDragState.active || photoDragState.draggedUid !== p.uid) return;
        const moved = commit
          ? reorderPhotoByUid(
              photoDragState.draggedUid,
              photoDragState.targetUid,
              photoDragState.placeAfter
            )
          : false;
        resetPhotoDragState({ rerender: moved });
      };

      handle.addEventListener("touchend", () => finishTouchDrag(true));
      handle.addEventListener("touchcancel", () => finishTouchDrag(false));
    }

    row.querySelector(".photo-cap-input").addEventListener("input", (e) => {
      p.caption = e.target.value;
    });
    row.querySelector(".photo-date-input").addEventListener("input", (e) => {
      p.dateTag = e.target.value;
    });
    const upBtn = row.querySelector(".move-up");
    if (upBtn) {
      upBtn.addEventListener("click", () => {
        [state.photos[idx - 1], state.photos[idx]] = [state.photos[idx], state.photos[idx - 1]];
        renderPhotoList();
      });
    }
    const downBtn = row.querySelector(".move-down");
    if (downBtn) {
      downBtn.addEventListener("click", () => {
        [state.photos[idx + 1], state.photos[idx]] = [state.photos[idx], state.photos[idx + 1]];
        renderPhotoList();
      });
    }
    row.querySelector(".remove-photo").addEventListener("click", () => {
      state.photos.splice(idx, 1);
      renderPhotoList();
    });

    listEl.appendChild(row);
  });
}

async function handlePhotoFiles(fileList) {
  const files = Array.from(fileList || []).filter(
    (f) => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name || "")
  );
  for (const rawFile of files) {
    if (state.photos.length >= 12) break;
    const isHeic = /\.(heic|heif)$/i.test(rawFile.name || "") || /heic|heif/i.test(rawFile.type || "");
    const localUrl = isHeic ? "/assets/themes/cat-atelier/seal.webp" : URL.createObjectURL(rawFile);
    const item = {
      uid: Math.random().toString(36).slice(2),
      localUrl,
      stagingId: null,
      uploading: true,
      progress: 5,
      caption: "",
      dateTag: ""
    };
    state.photos.push(item);
    renderPhotoList();

    try {
      const { file, uploaded } = await uploadPhoto(rawFile, (pct) => {
        item.progress = pct;
        updatePhotoProgressUI(item.uid, pct);
      });
      item.file = file;
      item.stagingId = uploaded.stagingId;
      if (uploaded.previewUrl && (isHeic || uploaded.convertedFromHeic)) {
        item.localUrl = uploaded.previewUrl;
      }
      item.uploading = false;
      renderPhotoList();
    } catch (err) {
      alert(`照片上傳失敗：${err.message}`);
      state.photos = state.photos.filter((x) => x.uid !== item.uid);
      renderPhotoList();
    }
  }
}

// 3. Video Upload Handling
async function handleVideoFile(file) {
  if (!file) return;
  const localUrl = URL.createObjectURL(file);
  const progressWrap = document.getElementById("videoProgressWrap");
  const progressFill = document.getElementById("videoProgressFill");
  const statusLabel = document.getElementById("videoStatusLabel");
  const previewBox = document.getElementById("videoPreviewBox");
  const fileNameEl = document.getElementById("videoFileName");

  state.video = {
    localUrl,
    file,
    stagingId: null,
    uploading: true,
    progress: 0,
    name: file.name
  };

  progressWrap.style.display = "block";
  progressFill.style.width = "2%";
  statusLabel.textContent = `上傳中：${file.name}…`;

  try {
    const res = await uploadFileWithProgress(file, (pct) => {
      progressFill.style.width = `${pct}%`;
      statusLabel.textContent = `上傳中：${file.name} (${pct}%)`;
    });
    state.video.stagingId = res.stagingId;
    state.video.uploading = false;
    progressWrap.style.display = "none";
    statusLabel.textContent = "點擊更換其他影片";
    previewBox.style.display = "block";
    fileNameEl.textContent = `🎬 已上傳：${file.name} (${(file.size / 1024 / 1024).toFixed(1)} MB)`;
  } catch (err) {
    state.video = null;
    progressWrap.style.display = "none";
    statusLabel.textContent = "點擊上傳一段短片";
    alert(`影片上傳失敗：${err.message}`);
  }
}

// 4. Vouchers List
function renderVouchers() {
  const container = document.getElementById("voucherList");
  container.innerHTML = "";
  state.vouchers.forEach((v, idx) => {
    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:var(--st-input-bg);padding:8px 10px;border-radius:12px;border:1px solid var(--st-border);";
    row.innerHTML = `
      <input type="text" class="st-input v-icon" value="${(v.icon || "").replace(/"/g, "&quot;")}" placeholder="${THEMES[state.themeId]?.motif || "🐾"}" title="留空會使用主題圖示" style="width:54px;text-align:center;padding:6px;" />
      <input type="text" class="st-input v-title" value="${(v.title || "").replace(/"/g, "&quot;")}" placeholder="兌換券名稱" style="flex:1;min-width:150px;padding:7px 10px;" />
      <input type="text" class="st-input v-note" value="${(v.note || "").replace(/"/g, "&quot;")}" placeholder="備註（選填）" style="flex:1;min-width:140px;padding:7px 10px;" />
      <button type="button" class="st-btn v-del" style="padding:5px 10px;font-size:12px;">✕</button>
    `;
    row.querySelector(".v-icon").addEventListener("input", (e) => {
      v.icon = e.target.value;
    });
    row.querySelector(".v-title").addEventListener("input", (e) => {
      v.title = e.target.value;
    });
    row.querySelector(".v-note").addEventListener("input", (e) => {
      v.note = e.target.value;
    });
    row.querySelector(".v-del").addEventListener("click", () => {
      state.vouchers.splice(idx, 1);
      renderVouchers();
      keepDraft();
    });
    container.appendChild(row);
  });
}

// Publishes the draft. Anything the server says it no longer has is uploaded again, then it tries once more.
async function publishDraft(onStatus) {
  const uploads = () => [...state.photos, state.video, state.giftImage].filter(Boolean);
  for (let attempt = 1; ; attempt++) {
    const res = await fetch("/api/cards", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        preferredSlug: document.getElementById("preferredSlug").value.trim(),
        foreverCode: document.getElementById("foreverCode").value.trim(),
        passcode: document.getElementById("passcode").value.trim(),
        previous: state.lastPublished,
        payload: collectDraftPayload()
      })
    });
    const data = await res.json();
    if (res.ok) {
      state.lastPublished = { slug: data.slug, manageToken: data.manageToken };
      // Converted photos were shown from their waiting copy, which now belongs to the card
      for (const item of uploads()) {
        if (item.localUrl.startsWith("/") && data.files[item.stagingId]) item.localUrl = data.files[item.stagingId];
      }
      renderPhotoList();
      return data;
    }
    const lost = uploads().filter((item) => item.file && data.missing?.includes(item.stagingId));
    if (!lost.length || attempt === 2) throw new Error(data.error || "建立失敗");
    for (const [i, item] of lost.entries()) {
      onStatus(`正在重新上傳檔案 ${i + 1} / ${lost.length}…`);
      const uploaded = await uploadFileWithProgress(item.file);
      item.stagingId = uploaded.stagingId;
      if (uploaded.convertedFromHeic) item.localUrl = uploaded.previewUrl;
    }
  }
}

// Convert SVG string to downloadable PNG
function downloadSvgAsPng(svgMarkup, filename = "birthday-card-qrcode.png") {
  const blob = new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 960;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#FFFDF9";
    ctx.fillRect(0, 0, 960, 960);
    ctx.drawImage(img, 40, 40, 880, 880);
    URL.revokeObjectURL(url);
    canvas.toBlob((pngBlob) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(pngBlob);
      a.download = filename;
      a.click();
    }, "image/png");
  };
  img.src = url;
}

// Show Publish Success Modal (Simple & Clean)
// Remember cards published from this device so opening them here is a creator preview:
// no view counts, no analytics, and voucher stamps stay on screen instead of being recorded.
const OWNED_CARDS_KEY = "pm_owned_cards";

function rememberOwnedCard(slug, manageToken) {
  if (!slug || !manageToken) return;
  try {
    const owned = JSON.parse(localStorage.getItem(OWNED_CARDS_KEY) || "{}") || {};
    owned[slug] = manageToken;
    localStorage.setItem(OWNED_CARDS_KEY, JSON.stringify(owned));
  } catch (_) {}
}

function showPublishModal(result) {
  document.dispatchEvent?.(new Event('brad:finish'));
  rememberOwnedCard(result.slug, result.manageToken);
  const modal = document.getElementById("publishModal");
  const content = document.getElementById("publishModalContent");
  const expDate = new Date(result.expiresAt);
  const expStr = `${expDate.getFullYear()}/${String(expDate.getMonth() + 1).padStart(2, "0")}/${String(expDate.getDate()).padStart(2, "0")}`;

  content.innerHTML = `
    <div style="text-align:center;">
      <div style="font-size:30px;line-height:1;">🎉🎂</div>
      <h2 style="font-family:'Noto Serif TC',serif;font-size:22px;margin:6px 0 4px;">生日卡片已建立！</h2>
      <p style="font-size:13px;color:var(--st-muted);margin:0 0 12px;">
        複製連結傳給對方，或下載 QR Code 小卡：
      </p>

      <div style="display:flex;gap:8px;align-items:center;background:var(--st-input-bg);padding:8px 10px;border-radius:12px;border:1px solid var(--st-border);">
        <input type="text" readonly value="${result.shareUrl}" id="publishedUrlInput" style="flex:1;border:none;background:transparent;font-size:13px;font-family:ui-monospace,monospace;color:var(--st-ink);outline:none;" />
        <button type="button" id="copyShareUrlBtn" class="st-btn st-btn-primary" style="padding:6px 14px;">複製連結</button>
      </div>

      <div class="st-grid-2" style="margin-top:14px;align-items:stretch;">
        <div style="padding:12px;border-radius:16px;background:#FFFDF9;border:1px solid var(--st-border);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;">
          <div style="width:136px;height:136px;">${result.qrSvg}</div>
          <button type="button" id="downloadQrPngBtn" class="st-btn" style="font-size:12px;padding:5px 12px;width:100%;">
            🏷️ 下載 QR Code (.png)
          </button>
        </div>

        <div style="padding:12px 14px;border-radius:16px;background:var(--st-accent-soft);text-align:left;font-size:12.5px;line-height:1.6;display:flex;flex-direction:column;justify-content:space-between;gap:8px;">
          <div>
            <div id="modalRetentionLine">⏳ <strong>期限：</strong>保留至 ${expStr}</div>
            <div style="margin-top:4px;">🔑 <strong>永久密語：</strong><code style="padding:2px 6px;border-radius:6px;background:#fff;font-weight:700;">${result.foreverCode}</code></div>
          </div>
          <button type="button" id="instantForeverBtn" class="st-btn" style="background:#fff;width:100%;font-size:12px;padding:7px 10px;">
            ♾️ 直接設為永久保存
          </button>
        </div>
      </div>

      <div style="margin-top:14px;display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <a href="${result.shareUrl}" target="_blank" class="st-btn st-btn-primary" style="padding:11px;">
          🚀 開啟卡片 ↗
        </a>
        <a href="/api/cards/${encodeURIComponent(result.slug)}/capsule" download class="st-btn" style="padding:11px;">
          📦 下載離線收藏檔
        </a>
      </div>
      <p style="font-size:11.5px;color:var(--st-muted);margin:8px 0 0;line-height:1.6;">
        👀 在這台裝置打開卡片會是預覽模式：不會算進瀏覽數，兌換券也只是模擬，對方收到時一切都是全新的。
      </p>

      <button type="button" id="closePublishModalBtn" class="st-btn" style="margin-top:8px;width:100%;border:none;background:transparent;color:var(--st-muted);padding:6px;">
        返回繼續編輯
      </button>
      <a href="https://portaly.cc/bradmakeitagain/support" target="_blank" rel="noopener noreferrer" style="display:flex;align-items:center;justify-content:center;width:fit-content;min-height:44px;margin:4px auto 0;font-size:13px;font-weight:400;color:var(--st-muted);text-underline-offset:3px">☕ 請 Brad 喝杯咖啡</a>
    </div>
  `;

  modal.style.display = "flex";

  content.querySelector("#copyShareUrlBtn").addEventListener("click", async (e) => {
    try {
      await navigator.clipboard.writeText(result.shareUrl);
      e.target.textContent = "✅ 已複製！";
      setTimeout(() => {
        e.target.textContent = "複製連結";
      }, 2000);
    } catch (_) {
      content.querySelector("#publishedUrlInput").select();
    }
  });

  content.querySelector("#downloadQrPngBtn").addEventListener("click", () => {
    downloadSvgAsPng(result.qrSvg, `${result.slug}-qrcode.png`);
  });

  content.querySelector("#instantForeverBtn").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = "設定中…";
    const pRes = await fetch(`/api/cards/${encodeURIComponent(result.slug)}/permanent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ manageToken: result.manageToken })
    });
    if (pRes.ok) {
      content.querySelector("#modalRetentionLine").innerHTML =
        `♾️ <strong>期限：</strong>已設為永久保存`;
      btn.textContent = "✅ 已永久保存";
    } else {
      btn.disabled = false;
      btn.textContent = "重試永久保存";
    }
  });

  content.querySelector("#closePublishModalBtn").addEventListener("click", () => {
    modal.style.display = "none";
  });
}

// Initialize Studio Events
function initStudio() {
  setupPhotoListDragContainer();
  renderPhotoList();
  applyPresetRole("wife", { replaceAll: true });
  restoreDraft();
  document.getElementById("draftClearBtn").addEventListener("click", () => {
    if (!confirm("這次寫的文字會清掉，換回範本，確定嗎？")) return;
    applyPresetRole(state.presetId, { replaceAll: true });
    for (const id of DRAFT_ONLY) document.getElementById(id).value = "";
    keepDraft();
    document.getElementById("draftNotice").hidden = true;
  });
  const form = document.getElementById("studioForm");
  for (const type of ["input", "change"]) {
    form.addEventListener(type, () => {
      clearTimeout(draftTimer);
      draftTimer = setTimeout(keepDraft, 400);
    });
  }
  window.addEventListener("pagehide", () => {
    if (draftTimer) keepDraft();
  });

  // Audio preview button
  const previewMusicBtn = document.getElementById("previewMusicBtn");
  previewMusicBtn.addEventListener("click", () => {
    studioAudio.unlockFromGesture();
    const style = document.getElementById("musicStyle").value;
    if (audioPreviewPlaying || style === "silent") {
      studioAudio.stop();
      audioPreviewPlaying = false;
      previewMusicBtn.textContent = "🎧 試聽音樂";
    } else {
      studioAudio.stop();
      studioAudio.start(style);
      audioPreviewPlaying = true;
      previewMusicBtn.textContent = "⏹️ 停止試聽";
    }
  });

  // Photo Dropzone
  const photoDrop = document.getElementById("photoDropzone");
  const photoInput = document.getElementById("photoFileInput");
  photoDrop.addEventListener("click", () => photoInput.click());
  photoInput.addEventListener("change", (e) => {
    handlePhotoFiles(e.target.files);
    photoInput.value = "";
  });
  photoDrop.addEventListener("dragover", (e) => {
    if (photoDragState.active) return;
    e.preventDefault();
  });
  photoDrop.addEventListener("drop", (e) => {
    if (photoDragState.active) return;
    e.preventDefault();
    if (e.dataTransfer?.files?.length) {
      handlePhotoFiles(e.dataTransfer.files);
    }
  });

  // Video Dropzone
  const videoDrop = document.getElementById("videoDropzone");
  const videoInput = document.getElementById("videoFileInput");
  videoDrop.addEventListener("click", () => videoInput.click());
  videoInput.addEventListener("change", (e) => {
    if (e.target.files[0]) handleVideoFile(e.target.files[0]);
    videoInput.value = "";
  });
  document.getElementById("removeVideoBtn").addEventListener("click", () => {
    state.video = null;
    document.getElementById("videoPreviewBox").style.display = "none";
    document.getElementById("videoStatusLabel").textContent = "點擊上傳一段短片";
  });

  // Gift Image Input
  const giftImgInput = document.getElementById("giftImageInput");
  const giftImgStatus = document.getElementById("giftImageStatus");
  giftImgInput.addEventListener("change", async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const localUrl = URL.createObjectURL(f);
    state.giftImage = { localUrl, stagingId: null, uploading: true };
    giftImgStatus.textContent = "圖片上傳中…";
    try {
      const { file, uploaded } = await uploadPhoto(f);
      state.giftImage.file = file;
      state.giftImage.stagingId = uploaded.stagingId;
      state.giftImage.uploading = false;
      giftImgStatus.textContent = `✅ 已附上：${f.name}`;
    } catch (err) {
      state.giftImage = null;
      giftImgStatus.textContent = `圖片上傳失敗：${err.message}`;
    }
  });

  // Preset & Custom Vouchers
  document.querySelectorAll(".preset-voucher-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state.vouchers.length >= 6) return;
      state.vouchers.push({
        icon: btn.dataset.icon,
        title: btn.dataset.title,
        note: btn.dataset.note
      });
      renderVouchers();
      keepDraft();
    });
  });

  document.getElementById("addCustomVoucherBtn").addEventListener("click", () => {
    if (state.vouchers.length >= 6) return;
    state.vouchers.push({ icon: "", title: "", note: "" });
    renderVouchers();
    keepDraft();
  });

  // Publish Submit
  document.getElementById("studioForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    studioAudio.stop();
    audioPreviewPlaying = false;

    const busyMedia =
      state.photos.some((p) => p.uploading) ||
      (state.video && state.video.uploading) ||
      (state.giftImage && state.giftImage.uploading);
    if (busyMedia) {
      alert("照片或影片還在上傳中，請稍候完成再發佈！");
      return;
    }

    const publishBtn = document.getElementById("publishBtn");
    const origText = publishBtn.textContent;
    publishBtn.disabled = true;
    publishBtn.textContent = "✨ 正在產生卡片連結…";

    try {
      const result = await publishDraft((text) => {
        publishBtn.textContent = text;
      });
      clearTimeout(draftTimer);
      draftTimer = 0;
      saveDraft(localStorage, null);
      document.getElementById("draftNotice").hidden = true;
      showPublishModal(result);
    } catch (err) {
      alert(`發佈失敗：${err.message}`);
    } finally {
      publishBtn.disabled = false;
      publishBtn.textContent = origText;
    }
  });
}

initStudio();
