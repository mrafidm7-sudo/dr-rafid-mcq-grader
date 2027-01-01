/**
 * Main Application Controller — Dr. MOHAMMED RAFID MCQ Grader (PWA v3)
 * Supports:
 *   - 6 Models: 10 / 20 / 25 questions × (A,B,C,D English OR أ،ب،ج،د Arabic)
 *   - Personalized Multi-Page Bubble Sheets PDF from Word (.docx) / PDF / Paste rosters
 *   - Optical 20-bit Barcode Serial # decoding & automatic Student Name matching
 *   - Strict grading rules (blank = 0, double = 0, wrong = 0, correct = 1)
 *   - Visual audit overlays, custom 4-corner calibration, PDF & native Word (.docx) reports
 */
(function () {
  'use strict';

  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = './lib/pdf.worker.min.js';
  }

  const HISTORY_STORAGE_KEY = 'dr_rafid_mcq_history_v1';

  const state = {
    screen: 'home',
    model: 10,
    lang: 'en', // 'en' (A,B,C,D) or 'ar' (أ,ب,ج,د)
    meta: {
      subject: '',
      section: '',
      date: new Date().toISOString().slice(0, 10)
    },
    activeRosterId: '',
    sheets: [], // { id, fileName, dataUrl, rotation, serial, barcodeMatched, detectedLang, studentName, section, subject, analysis, overrides, grade }
    answerKey: {},
    threshold: 0.28,
    sortBy: 'serial', // 'serial' | 'name' | 'score'
    customGrid: null,
    inspectingId: null,
    inspectTempOverrides: {},
    calibTargetId: null,
    calibCorners: null,
    calibDragKey: null,
    rosterDraft: [] // [{ serial, name, section }]
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  let toastTimer = null;
  function showToast(msg, ms = 3000) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  function showLoading(title, sub = 'يرجى الانتظار قليلاً') {
    $('#loading-text').textContent = title;
    $('#loading-sub').textContent = sub;
    $('#loading-overlay').classList.add('show');
  }

  function hideLoading() {
    $('#loading-overlay').classList.remove('show');
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function formatModelLabel(n) {
    return n === 10 ? '10 أسئلة' : `${n} سؤالاً`;
  }

  function formatChoiceDesc(lang) {
    return lang === 'ar' ? 'أ، ب، ج، د' : 'A, B, C, D';
  }

  function optLabel(key, lang = state.lang) {
    return window.SheetTemplate.getOptionLabel(key, lang);
  }

  function uid() {
    return 'sh_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  }

  // ==================== HOME LANGUAGE SWITCHER ====================
  function setHomeLang(lang) {
    state.lang = lang === 'ar' ? 'ar' : 'en';
    $('#home-lang-en').classList.toggle('active', state.lang === 'en');
    $('#home-lang-ar').classList.toggle('active', state.lang === 'ar');

    const desc = formatChoiceDesc(state.lang);
    $('#model-desc-10').textContent = `أربع اختيارات (${desc}) · الدرجة الكلية: 10 درجات`;
    $('#model-desc-20').textContent = `أربع اختيارات (${desc}) · الدرجة الكلية: 20 درجة`;
    $('#model-desc-25').textContent = `أربع اختيارات (${desc}) · الدرجة الكلية: 25 درجة`;
  }

  // ==================== NAVIGATION ====================
  const STEP_ORDER = ['home', 'upload', 'key', 'results'];

  function goTo(screen) {
    state.screen = screen;
    $$('.screen').forEach((s) => s.classList.remove('active'));
    $(`#screen-${screen}`).classList.add('active');

    const isHome = screen === 'home';
    $('#topbar').classList.toggle('hidden', isHome);
    $('#stepper').classList.toggle('hidden', isHome);
    $('#topbar-model-badge').textContent = `${state.model} · ${state.lang === 'ar' ? 'أبجد' : 'ABCD'}`;
    if ($('#upload-lang-pill')) {
      $('#upload-lang-pill').textContent = formatChoiceDesc(state.lang);
    }

    const curIdx = STEP_ORDER.indexOf(screen);
    $$('.step-pill').forEach((pill) => {
      const idx = STEP_ORDER.indexOf(pill.dataset.step);
      pill.classList.toggle('active', idx === curIdx);
      pill.classList.toggle('done', idx < curIdx);
    });

    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (screen === 'upload') {
      populateUploadRosterSelect();
      renderSheets();
    }
    if (screen === 'key') renderAnswerKey();
    if (screen === 'results') renderResults();
  }

  function syncMetaFromInputs() {
    state.meta.subject = $('#meta-subject').value.trim();
    state.meta.section = $('#meta-section').value.trim();
    state.meta.date = $('#meta-date').value || new Date().toISOString().slice(0, 10);
  }

  function selectModel(count) {
    state.model = Number(count);
    state.answerKey = {};
    state.sheets = [];
    state.customGrid = null;
    $('#meta-date').value = state.meta.date;
    goTo('upload');
  }

  // ==================== ROSTER & BARCODE MATCHING ====================
  function getActiveRosterObj() {
    if (!state.activeRosterId) return null;
    return window.RosterManager.getSavedRosters().find((r) => r.id === state.activeRosterId) || null;
  }

  function populateUploadRosterSelect() {
    const sel = $('#upload-roster-select');
    if (!sel) return;
    const saved = window.RosterManager.getSavedRosters();
    const prev = state.activeRosterId;
    sel.innerHTML = `<option value="">تعرّف تلقائي من جميع القوائم المحفوظة (${saved.length})</option>` +
      saved.map((r) => `<option value="${r.id}">${escapeHtml(r.title)} (${r.students.length} طالب · ${r.model} · ${r.lang === 'ar' ? 'أبجد' : 'ABCD'})</option>`).join('');
    sel.value = saved.some((r) => r.id === prev) ? prev : '';
  }

  function applyBarcodeMatchToSheet(sheet, idxFallback) {
    const bc = sheet.analysis && sheet.analysis.barcode;
    if (!bc) {
      sheet.barcodeMatched = false;
      return false;
    }

    sheet.serial = bc.serial;
    sheet.detectedLang = bc.lang;
    const activeRoster = getActiveRosterObj();
    const matched = window.RosterManager.findStudentBySerial(bc.serial, activeRoster, bc.model || state.model, bc.lang);
    if (matched) {
      sheet.studentName = matched.name;
      if (matched.section) sheet.section = matched.section;
      if (matched.subject && !sheet.subject) sheet.subject = matched.subject;
      sheet.barcodeMatched = true;
      return true;
    }

    sheet.barcodeMatched = false;
    if (!sheet.studentName || /^طالب \d+$/.test(sheet.studentName)) {
      sheet.studentName = `طالب (تسلسل ${bc.serial || idxFallback + 1})`;
    }
    return false;
  }

  function rematchAllBarcodes() {
    let matchedCount = 0;
    let barcodeCount = 0;
    state.sheets.forEach((sh, idx) => {
      if (sh.analysis && sh.analysis.barcode) barcodeCount++;
      if (applyBarcodeMatchToSheet(sh, idx)) matchedCount++;
    });

    const status = $('#upload-roster-status');
    if (state.sheets.length > 0 && barcodeCount > 0) {
      status.classList.remove('hidden', 'warn');
      if (matchedCount === barcodeCount) {
        status.textContent = `تمت مطابقة ${matchedCount} من ${barcodeCount} ورقة بالباركود مع أسماء الطلبة بنجاح!`;
      } else {
        status.classList.add('warn');
        status.textContent = `تمت قراءة ${barcodeCount} باركود وتطابقت ${matchedCount} أسماء. ارفع قائمة الشعبة لإكمال المطابقة.`;
      }
    } else {
      status.classList.add('hidden');
    }

    renderSheets();
    return { matchedCount, barcodeCount };
  }

  // ==================== FILE IMPORT (PDF / IMAGES / CAMERA) ====================
  async function importPdfFile(file) {
    if (!window.pdfjsLib) {
      showToast('مكتبة قراءة PDF غير متاحة حالياً');
      return;
    }
    showLoading('جاري قراءة ملف PDF...', 'استخراج الصفحات وقراءة الباركود ومحاذاتها');
    try {
      const buf = await file.arrayBuffer();
      const pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
      const total = pdf.numPages;

      for (let p = 1; p <= total; p++) {
        showLoading(`جاري تحليل صفحة ${p} من ${total}...`, 'البحث عن علامات المحاذاة وباركود الطالب');
        const page = await pdf.getPage(p);
        const vp1 = page.getViewport({ scale: 1 });
        const targetW = 1400;
        const scale = Math.min(2.5, targetW / vp1.width);
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;

        const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
        const analysis = await window.OMREngine.analyzeSheetImage(dataUrl, 0);

        const sheet = {
          id: uid(),
          fileName: `${file.name} — ص${p}`,
          dataUrl,
          rotation: 0,
          serial: null,
          barcodeMatched: false,
          detectedLang: analysis.barcode ? analysis.barcode.lang : null,
          studentName: `طالب ${state.sheets.length + 1}`,
          section: state.meta.section || '',
          subject: state.meta.subject || '',
          analysis,
          overrides: {},
          grade: null
        };
        applyBarcodeMatchToSheet(sheet, state.sheets.length);
        state.sheets.push(sheet);
      }

      const { matchedCount, barcodeCount } = rematchAllBarcodes();
      if (barcodeCount > 0 && matchedCount > 0) {
        showToast(`تم إدراج ${total} ورقة ومطابقة ${matchedCount} أسماء تلقائياً بالباركود!`);
      } else {
        showToast(`تم إدراج ${total} ورقة من ملف PDF بنجاح`);
      }
    } catch (err) {
      console.error(err);
      showToast('تعذر قراءة ملف PDF. تأكد من أن الملف غير محمي بكلمة مرور.');
    } finally {
      hideLoading();
    }
  }

  async function importImageFiles(files) {
    if (!files || !files.length) return;
    showLoading('جاري تجهيز الصور...', `عدد الصور: ${files.length}`);
    let added = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        showLoading(`تحليل الصورة ${i + 1} من ${files.length}...`, 'البحث عن علامات المحاذاة وباركود الطالب');
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        const analysis = await window.OMREngine.analyzeSheetImage(dataUrl, 0);
        const sheet = {
          id: uid(),
          fileName: file.name || `صورة ${state.sheets.length + 1}`,
          dataUrl,
          rotation: 0,
          serial: null,
          barcodeMatched: false,
          detectedLang: analysis.barcode ? analysis.barcode.lang : null,
          studentName: `طالب ${state.sheets.length + 1}`,
          section: state.meta.section || '',
          subject: state.meta.subject || '',
          analysis,
          overrides: {},
          grade: null
        };
        applyBarcodeMatchToSheet(sheet, state.sheets.length);
        state.sheets.push(sheet);
        added++;
      }
      const { matchedCount } = rematchAllBarcodes();
      showToast(matchedCount > 0
        ? `تم إدراج ${added} ورقة ومطابقة ${matchedCount} أسماء تلقائياً!`
        : `تم إدراج ${added} ورقة بنجاح`);
    } catch (err) {
      console.error(err);
      showToast('حدث خطأ أثناء قراءة إحدى الصور');
    } finally {
      hideLoading();
    }
  }

  /**
   * Generates 4 realistic skewed student sheets with REAL printed binary barcodes
   * matching the currently selected Model (10/20/25) AND Language (A,B,C,D or أ،ب،ج،د),
   * then decodes those barcodes live to auto-match student names & serial numbers!
   */
  async function loadDemoSheets() {
    syncMetaFromInputs();
    if (!state.meta.subject) {
      state.meta.subject = 'التشريح الطبي';
      $('#meta-subject').value = state.meta.subject;
    }
    if (!state.meta.section) {
      state.meta.section = 'A';
      $('#meta-section').value = state.meta.section;
    }

    showLoading('جاري إنشاء أوراق تجريبية بالباركود...', `نموذج ${formatModelLabel(state.model)} · اختيارات (${formatChoiceDesc(state.lang)})`);
    try {
      const n = state.model;
      const lang = state.lang;
      const opts = ['A', 'B', 'C', 'D'];
      const demoKey = {};
      for (let q = 1; q <= n; q++) demoKey[q] = opts[(q * 3 + 1) % 4];
      state.answerKey = demoKey;

      const buildMarks = (modifier) => {
        const marks = {};
        for (let q = 1; q <= n; q++) marks[q] = modifier(q, demoKey[q], opts);
        return marks;
      };
      const wrongOf = (k) => opts[(opts.indexOf(k) + 1) % 4];
      const otherOf = (k) => opts[(opts.indexOf(k) + 2) % 4];

      // Deliberately SHUFFLE serial order [3, 1, 6, 4] to prove barcode auto-matching & sorting!
      const students = [
        {
          serial: 3, name: 'مصطفى عادل حسين', section: 'B', rotateDeg: 2.0,
          paperTint: 'rgba(248, 246, 240, 0.3)',
          marks: buildMarks((q, k) => {
            if (q === 2 || (n >= 20 && q === 17)) return null;
            if (q === 5 || (n >= 25 && q === 22)) return [k, otherOf(k)];
            if (q === 8) return wrongOf(k);
            return k;
          })
        },
        {
          serial: 1, name: 'زينب محمد جاسم', section: 'A', rotateDeg: 1.5,
          paperTint: 'rgba(245, 243, 236, 0.35)',
          marks: buildMarks((q, k) => k)
        },
        {
          serial: 6, name: 'نور الهدى طارق', section: 'B', rotateDeg: -1.1,
          paperTint: 'rgba(242, 240, 235, 0.28)',
          marks: buildMarks((q, k) => {
            if (q % 4 === 0) return wrongOf(k);
            if (q === 7) return null;
            if (q === 9) return [wrongOf(k), otherOf(k)];
            return k;
          })
        },
        {
          serial: 2, name: 'علي حسن كريم', section: 'A', rotateDeg: -1.8,
          paperTint: 'rgba(240, 240, 238, 0.3)',
          marks: buildMarks((q, k) => (q === 3 || (n >= 20 && q === 14) ? wrongOf(k) : k))
        }
      ];

      // Save matching demo roster so barcode decoding resolves exact names & serials!
      const savedRoster = window.RosterManager.saveRoster({
        id: 'demo_roster_' + n + '_' + lang,
        title: `قائمة تجريبية — ${state.meta.subject} (${formatModelLabel(n)})`,
        model: n,
        lang,
        subject: state.meta.subject,
        section: state.meta.section,
        date: state.meta.date,
        students: students.map((s) => ({ serial: s.serial, name: s.name, section: s.section }))
      });
      state.activeRosterId = savedRoster.id;
      populateUploadRosterSelect();

      state.sheets = [];
      for (const st of students) {
        const dataUrl = window.SheetTemplate.createDemoSheetDataUrl(n, {
          lang,
          serial: st.serial,
          name: st.name,
          section: st.section,
          subject: state.meta.subject,
          studentId: String(st.serial),
          date: state.meta.date,
          rotateDeg: st.rotateDeg,
          paperTint: st.paperTint,
          marks: st.marks,
          jitter: true
        });
        const analysis = await window.OMREngine.analyzeSheetImage(dataUrl, 0);
        const sheet = {
          id: uid(),
          fileName: `ورقة_${st.serial}.jpg`,
          dataUrl,
          rotation: 0,
          serial: null,
          barcodeMatched: false,
          detectedLang: analysis.barcode ? analysis.barcode.lang : lang,
          // Start blank to PROVE name comes straight from optical barcode lookup!
          studentName: 'غير معروف',
          section: '',
          subject: state.meta.subject,
          analysis,
          overrides: {},
          grade: null
        };
        applyBarcodeMatchToSheet(sheet, state.sheets.length);
        state.sheets.push(sheet);
      }

      const { matchedCount } = rematchAllBarcodes();
      showToast(`تم تحميل 4 أوراق (${formatChoiceDesc(lang)}) ومطابقة ${matchedCount}/4 أسماء بالباركود!`);
    } finally {
      hideLoading();
    }
  }

  function renderSheets() {
    const count = state.sheets.length;
    $('#sheet-count-label').textContent = `${count} ${count === 1 ? 'ورقة' : 'أوراق'}`;
    $('#btn-to-key').disabled = count === 0;
    $('#sheets-empty').classList.toggle('hidden', count > 0);

    const grid = $('#sheet-grid');
    grid.innerHTML = '';

    state.sheets.forEach((sheet, idx) => {
      const card = document.createElement('div');
      card.className = 'sheet-thumb';
      const isAuto = sheet.analysis && sheet.analysis.alignedMode === 'auto';
      const badgeClass = sheet.barcodeMatched ? 'ok' : (isAuto ? 'ok' : 'warn');
      const badgeText = sheet.barcodeMatched
        ? `ت: ${sheet.serial} ✓`
        : (isAuto ? 'محاذاة آلية' : 'خارجية');
      const displayLabel = sheet.serial ? `${sheet.serial}. ${sheet.studentName}` : `${idx + 1}. ${sheet.studentName}`;

      card.innerHTML = `
        <div class="sheet-thumb-img">
          <img src="${sheet.dataUrl}" alt="${escapeHtml(sheet.fileName)}" style="transform: rotate(${sheet.rotation}deg);">
          <span class="sheet-thumb-badge ${badgeClass}">${escapeHtml(badgeText)}</span>
        </div>
        <div class="sheet-thumb-foot">
          <span class="sheet-thumb-name" title="${escapeHtml(displayLabel)}">${escapeHtml(displayLabel)}</span>
          <div style="display:flex;gap:3px;">
            <button type="button" class="mini-icon-btn" data-rotate="${sheet.id}" title="تدوير 90°">↻</button>
            <button type="button" class="mini-icon-btn danger" data-remove="${sheet.id}" title="حذف">✕</button>
          </div>
        </div>
      `;
      grid.appendChild(card);
    });

    grid.querySelectorAll('[data-remove]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.sheets = state.sheets.filter((s) => s.id !== btn.dataset.remove);
        renderSheets();
      });
    });

    grid.querySelectorAll('[data-rotate]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sh = state.sheets.find((s) => s.id === btn.dataset.rotate);
        if (!sh) return;
        sh.rotation = (sh.rotation + 90) % 360;
        showLoading('جاري إعادة محاذاة الورقة وقراءة الباركود...');
        try {
          sh.analysis = await window.OMREngine.analyzeSheetImage(sh.dataUrl, sh.rotation);
          applyBarcodeMatchToSheet(sh, state.sheets.indexOf(sh));
          rematchAllBarcodes();
        } finally {
          hideLoading();
        }
      });
    });
  }

  // ==================== ANSWER KEY (EN & AR) ====================
  function renderAnswerKey() {
    const n = state.model;
    const isAr = state.lang === 'ar';
    $('#key-model-text').textContent = `${formatModelLabel(n)} · (${formatChoiceDesc(state.lang)})`;
    $('#key-total-score').textContent = `الدرجة الكلية: ${n}`;
    $('#quick-key-input').placeholder = isAr
      ? 'إدخال سريع: مثال ابجدابجد...'
      : 'إدخال سريع: مثال ABCDABCD...';

    const list = $('#key-list');
    list.innerHTML = '';

    const opts = window.SheetTemplate.getOptionLabelsArray(state.lang);

    for (let q = 1; q <= n; q++) {
      const selected = state.answerKey[q] || '';
      const row = document.createElement('div');
      row.className = 'key-row';
      row.dataset.q = String(q);

      const buttons = opts.map((o) => `
        <button type="button" class="bubble-btn ${selected === o.key ? 'selected' : ''}" data-q="${q}" data-opt="${o.key}">${o.label}</button>
      `).join('');

      row.innerHTML = `
        <div class="key-qnum">س ${q}</div>
        <div class="key-options" style="direction:${isAr ? 'rtl' : 'ltr'};">${buttons}</div>
      `;
      list.appendChild(row);
    }

    list.querySelectorAll('.bubble-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = Number(btn.dataset.q);
        const opt = btn.dataset.opt;
        state.answerKey[q] = opt;
        const row = btn.closest('.key-row');
        row.classList.remove('missing');
        row.querySelectorAll('.bubble-btn').forEach((b) => b.classList.toggle('selected', b.dataset.opt === opt));
        updateKeyProgress();
      });
    });

    updateKeyProgress();
  }

  function updateKeyProgress() {
    const n = state.model;
    let filled = 0;
    for (let q = 1; q <= n; q++) {
      if (state.answerKey[q]) filled++;
    }
    $('#key-progress-text').textContent = `تم تحديد ${filled} من ${n}`;
    $('#key-progress-fill').style.width = `${Math.round((filled / n) * 100)}%`;
  }

  function applyQuickKey() {
    const rawStr = $('#quick-key-input').value.toUpperCase();
    // Map Arabic letters (أ/إ/آ/ا -> A, ب -> B, ج -> C, د -> D) cleanly!
    const mapped = [];
    for (const ch of rawStr) {
      if (ch === 'A' || ch === 'أ' || ch === 'ا' || ch === 'إ' || ch === 'آ') mapped.push('A');
      else if (ch === 'B' || ch === 'ب') mapped.push('B');
      else if (ch === 'C' || ch === 'ج') mapped.push('C');
      else if (ch === 'D' || ch === 'د') mapped.push('D');
    }
    if (!mapped.length) {
      showToast('أدخل الإجابات الصحيحة بأحرف (A B C D) أو (أ ب ج د)');
      return;
    }
    const max = Math.min(mapped.length, state.model);
    for (let i = 0; i < max; i++) state.answerKey[i + 1] = mapped[i];
    renderAnswerKey();
    showToast(`تم تعبئة ${max} إجابة تلقائياً`);
  }

  // ==================== GRADING & SORTING ====================
  function getSortedSheets() {
    const copy = [...state.sheets];
    if (state.sortBy === 'name') {
      copy.sort((a, b) => (a.studentName || '').localeCompare(b.studentName || '', 'ar'));
    } else if (state.sortBy === 'score') {
      copy.sort((a, b) => ((b.grade && b.grade.score) || 0) - ((a.grade && a.grade.score) || 0));
    } else {
      // Default: sort by real Serial # ascending!
      copy.sort((a, b) => {
        const sa = Number(a.serial) || 999999;
        const sb = Number(b.serial) || 999999;
        if (sa !== sb) return sa - sb;
        return state.sheets.indexOf(a) - state.sheets.indexOf(b);
      });
    }
    return copy;
  }

  function gradeAllSheets() {
    state.sheets.forEach((sheet) => {
      const isAuto = sheet.analysis && sheet.analysis.alignedMode === 'auto';
      const canvas = isAuto ? sheet.analysis.alignedCanvas : sheet.analysis.sourceCanvas;
      const useCustom = !isAuto && state.customGrid;
      const effectiveLang = sheet.detectedLang || state.lang;
      sheet.grade = window.OMREngine.gradeSheetCanvas(canvas, state.model, state.answerKey, {
        threshold: state.threshold,
        lang: effectiveLang,
        customGrid: useCustom ? state.customGrid : null,
        overrides: sheet.overrides
      });
    });
  }

  async function runGradingWorkflow() {
    const missing = [];
    for (let q = 1; q <= state.model; q++) {
      if (!state.answerKey[q]) missing.push(q);
    }
    if (missing.length > 0) {
      $$('.key-row').forEach((row) => {
        row.classList.toggle('missing', missing.includes(Number(row.dataset.q)));
      });
      const firstRow = $(`.key-row[data-q="${missing[0]}"]`);
      if (firstRow) firstRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
      showToast(`يرجى تحديد الإجابة الصحيحة للأسئلة المتبقية (${missing.length})`);
      return;
    }

    showLoading('جاري تصحيح أوراق الامتحان بدقة...', `تطبيق قواعد التظليل ومطابقة أسماء الطلبة (${state.sheets.length} ورقة)`);
    await new Promise((r) => setTimeout(r, 120));
    try {
      gradeAllSheets();
      goTo('results');
      showToast('اكتمل التصحيح بنجاح! اضغط على أي طالب للمراجعة البصرية.');
    } finally {
      hideLoading();
    }
  }

  function renderResults() {
    const sorted = getSortedSheets();
    const stats = window.ExportEngine.computeStats(sorted, state.model);
    $('#stat-count').textContent = stats.count;
    $('#stat-avg').textContent = `${stats.avg}/${state.model}`;
    $('#stat-max').textContent = stats.max;
    $('#stat-pass').textContent = `${stats.passRate}%`;
    $('#stat-pass').className = 'stat-value ' + (stats.passRate >= 50 ? 'success' : 'danger');

    $$('.sort-pill').forEach((p) => p.classList.toggle('active', p.dataset.sort === state.sortBy));

    const unalignedCount = state.sheets.filter((s) => s.analysis && s.analysis.alignedMode !== 'auto').length;
    const banner = $('#unaligned-banner');
    if (unalignedCount > 0 && !state.customGrid) {
      banner.classList.remove('hidden');
      $('#unaligned-text').textContent = `تم اكتشاف ${unalignedCount} ورقة بنموذج خارجي. اضغط «معايرة الشبكة» لتحديد مواقع الدوائر بدقة.`;
    } else if (unalignedCount > 0 && state.customGrid) {
      banner.classList.remove('hidden');
      $('#unaligned-text').textContent = `تمت معايرة الشبكة الخارجية وتطبيقها على ${unalignedCount} ورقة.`;
    } else {
      banner.classList.add('hidden');
    }

    const list = $('#result-list');
    list.innerHTML = '';

    sorted.forEach((sheet, idx) => {
      const g = sheet.grade;
      if (!g) return;
      const passed = g.percentage >= 50;
      const serialDisplay = sheet.serial ? sheet.serial : (idx + 1);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'result-card';
      btn.innerHTML = `
        <div class="score-ring ${passed ? 'pass' : 'fail'}">
          <strong>${g.score}</strong>
          <span>من ${state.model}</span>
        </div>
        <div class="result-meta">
          <div class="result-name">
            <span class="serial-chip">ت ${escapeHtml(serialDisplay)}</span>
            ${escapeHtml(sheet.studentName || `طالب ${serialDisplay}`)}
          </div>
          <div class="result-sub">الشعبة: ${escapeHtml(sheet.section || state.meta.section || '—')} · ${escapeHtml(sheet.subject || state.meta.subject || '—')} · ${window.ExportEngine.getGradeLabel(g.percentage)}</div>
          <div class="chip-row">
            <span class="chip ok">صحيح: ${g.correctCount}</span>
            <span class="chip err">خطأ: ${g.wrongCount}</span>
            <span class="chip blank">متروك: ${g.blankCount}</span>
            <span class="chip dbl">مزدوج: ${g.doubleCount}</span>
            ${sheet.barcodeMatched ? '<span class="chip barcode">باركود ✓</span>' : ''}
          </div>
        </div>
        <span class="model-arrow" style="width:30px;height:30px;">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M15 18l-6-6 6-6"/></svg>
        </span>
      `;
      btn.addEventListener('click', () => openInspectModal(sheet.id));
      list.appendChild(btn);
    });
  }

  // ==================== INSPECT / VISUAL AUDIT MODAL ====================
  function openInspectModal(sheetId) {
    const sheet = state.sheets.find((s) => s.id === sheetId);
    if (!sheet || !sheet.grade) return;

    state.inspectingId = sheetId;
    state.inspectTempOverrides = { ...sheet.overrides };

    $('#inspect-title').textContent = `مراجعة ورقة: ${sheet.studentName}`;
    $('#inspect-serial').value = sheet.serial || '';
    $('#inspect-name').value = sheet.studentName || '';
    $('#inspect-section').value = sheet.section || state.meta.section || '';
    $('#inspect-subject').value = sheet.subject || state.meta.subject || '';

    const cropWrap = $('#inspect-header-wrap');
    if (sheet.analysis && sheet.analysis.headerCropUrl) {
      cropWrap.classList.remove('hidden');
      $('#inspect-header-img').src = sheet.analysis.headerCropUrl;
    } else {
      cropWrap.classList.add('hidden');
    }

    refreshInspectContent(sheet);
    $('#modal-inspect').classList.add('open');
  }

  function refreshInspectContent(sheet) {
    const isAuto = sheet.analysis && sheet.analysis.alignedMode === 'auto';
    const baseCanvas = isAuto ? sheet.analysis.alignedCanvas : sheet.analysis.sourceCanvas;
    const effLang = sheet.detectedLang || state.lang;
    const tempGrade = window.OMREngine.gradeSheetCanvas(baseCanvas, state.model, state.answerKey, {
      threshold: state.threshold,
      lang: effLang,
      customGrid: !isAuto && state.customGrid ? state.customGrid : null,
      overrides: state.inspectTempOverrides
    });

    window.OMREngine.drawVerificationOverlay($('#inspect-canvas'), baseCanvas, tempGrade);
    $('#inspect-score-summary').textContent = `الدرجة: ${tempGrade.score} / ${state.model} (${tempGrade.percentage}%)`;

    const opts = window.SheetTemplate.getOptionLabelsArray(effLang);
    const tbody = $('#inspect-q-table tbody');
    tbody.innerHTML = '';

    tempGrade.details.forEach((d) => {
      const tr = document.createElement('tr');
      let readTxt = 'متروك';
      let stChip = '<span class="chip blank">متروك</span>';
      if (d.status === 'correct') {
        readTxt = optLabel(d.detected[0], effLang);
        stChip = '<span class="chip ok">صحيح</span>';
      } else if (d.status === 'wrong') {
        readTxt = optLabel(d.detected[0], effLang);
        stChip = '<span class="chip err">خطأ</span>';
      } else if (d.status === 'double') {
        readTxt = d.detected.map((x) => optLabel(x, effLang)).join('،');
        stChip = '<span class="chip dbl">مزدوج</span>';
      }

      const curOv = Object.prototype.hasOwnProperty.call(state.inspectTempOverrides, d.q)
        ? state.inspectTempOverrides[d.q]
        : 'auto';

      tr.innerHTML = `
        <td style="font-weight:700;color:var(--gold-light);">${d.q}</td>
        <td style="font-weight:700;">${optLabel(d.correctAns, effLang)}</td>
        <td style="font-weight:700;">${escapeHtml(readTxt)}</td>
        <td>${stChip}</td>
        <td style="font-weight:700;color:${d.points ? '#34D399' : '#FCA5A5'};">${d.points}</td>
        <td>
          <select class="override-select" data-ov-q="${d.q}">
            <option value="auto" ${curOv === 'auto' ? 'selected' : ''}>تلقائي</option>
            ${opts.map((o) => `<option value="${o.key}" ${curOv === o.key ? 'selected' : ''}>${o.label}</option>`).join('')}
            <option value="blank" ${curOv === 'blank' ? 'selected' : ''}>متروك (0)</option>
            <option value="double" ${curOv === 'double' ? 'selected' : ''}>مزدوج (0)</option>
          </select>
        </td>
      `;
      tbody.appendChild(tr);
    });

    tbody.querySelectorAll('.override-select').forEach((sel) => {
      sel.addEventListener('change', () => {
        const q = Number(sel.dataset.ovQ);
        if (sel.value === 'auto') delete state.inspectTempOverrides[q];
        else state.inspectTempOverrides[q] = sel.value;
        refreshInspectContent(sheet);
      });
    });
  }

  function saveInspectModal() {
    const sheet = state.sheets.find((s) => s.id === state.inspectingId);
    if (sheet) {
      const sVal = Number($('#inspect-serial').value);
      if (Number.isFinite(sVal) && sVal > 0) sheet.serial = sVal;
      sheet.studentName = $('#inspect-name').value.trim() || sheet.studentName;
      sheet.section = $('#inspect-section').value.trim();
      sheet.subject = $('#inspect-subject').value.trim();
      sheet.overrides = { ...state.inspectTempOverrides };
      gradeAllSheets();
      renderResults();
      showToast('تم حفظ تعديلات الطالب وتحديث التقرير');
    }
    $('#modal-inspect').classList.remove('open');
  }

  // ==================== ROSTER & PERSONALIZED PDF MODAL ====================
  function openRosterModal() {
    $('#roster-model').value = String(state.model);
    $('#roster-lang').value = state.lang;
    $('#roster-subject').value = state.meta.subject || '';
    $('#roster-section').value = state.meta.section || '';
    $('#roster-date').value = state.meta.date || new Date().toISOString().slice(0, 10);
    $('#roster-parse-alert').classList.add('hidden');
    renderRosterTable();
    renderSavedRostersList();
    $('#modal-roster').classList.add('open');
  }

  function showRosterAlert(msg, isWarn = false) {
    const el = $('#roster-parse-alert');
    if (!msg) { el.classList.add('hidden'); return; }
    el.textContent = msg;
    el.classList.toggle('warn', isWarn);
    el.classList.remove('hidden');
  }

  function syncRosterDraftFromTable() {
    const rows = $$('#roster-tbody tr[data-idx]');
    if (!rows.length) return;
    state.rosterDraft = rows.map((tr, i) => ({
      serial: Number(tr.querySelector('[data-field="serial"]').value) || (i + 1),
      name: tr.querySelector('[data-field="name"]').value.trim(),
      section: tr.querySelector('[data-field="section"]').value.trim()
    })).filter((r) => r.name.length > 0);
  }

  function renderRosterTable() {
    const tbody = $('#roster-tbody');
    $('#roster-count-badge').textContent = `${state.rosterDraft.length} طالب`;

    if (!state.rosterDraft.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-state" style="padding:16px;">ارفع ملف Word (.docx) أو PDF أو الصق الأسماء لتظهر هنا.</td></tr>';
      return;
    }

    tbody.innerHTML = state.rosterDraft.map((st, idx) => `
      <tr data-idx="${idx}">
        <td><input type="number" min="1" max="4095" class="serial-inp" data-field="serial" value="${escapeHtml(st.serial)}"></td>
        <td><input type="text" data-field="name" value="${escapeHtml(st.name)}" placeholder="اسم الطالب"></td>
        <td><input type="text" data-field="section" value="${escapeHtml(st.section || '')}" placeholder="الشعبة"></td>
        <td style="text-align:center;"><button type="button" class="mini-icon-btn danger" data-del-st="${idx}" title="حذف">✕</button></td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-del-st]').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncRosterDraftFromTable();
        state.rosterDraft.splice(Number(btn.dataset.delSt), 1);
        renderRosterTable();
      });
    });
  }

  function renderSavedRostersList() {
    const container = $('#saved-rosters-list');
    const saved = window.RosterManager.getSavedRosters();
    if (!saved.length) {
      container.innerHTML = '<div style="font-size:0.78rem;color:var(--text-muted);">لا توجد قوائم محفوظة بعد.</div>';
      return;
    }
    container.innerHTML = saved.map((r) => `
      <div class="history-item">
        <div style="min-width:0;flex:1;">
          <div style="font-size:0.84rem;font-weight:700;color:var(--gold-light);">${escapeHtml(r.title)}</div>
          <div style="font-size:0.72rem;color:var(--text-secondary);">${r.students.length} طالب · ${formatModelLabel(r.model)} · ${r.lang === 'ar' ? 'أ،ب،ج،د' : 'A,B,C,D'}</div>
        </div>
        <div style="display:flex;gap:5px;">
          <button type="button" class="btn btn-dark btn-sm" data-load-roster="${r.id}">تحميل</button>
          <button type="button" class="mini-icon-btn danger" data-del-roster="${r.id}" title="حذف">✕</button>
        </div>
      </div>
    `).join('');

    container.querySelectorAll('[data-load-roster]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = saved.find((x) => x.id === btn.dataset.loadRoster);
        if (!found) return;
        $('#roster-model').value = String(found.model);
        $('#roster-lang').value = found.lang;
        $('#roster-subject').value = found.subject || '';
        $('#roster-section').value = found.section || '';
        $('#roster-date').value = found.date || state.meta.date;
        state.rosterDraft = found.students.map((s) => ({ ...s }));
        renderRosterTable();
        showRosterAlert(`تم تحميل «${found.title}» (${found.students.length} طالب)`);
      });
    });

    container.querySelectorAll('[data-del-roster]').forEach((btn) => {
      btn.addEventListener('click', () => {
        window.RosterManager.deleteRoster(btn.dataset.delRoster);
        if (state.activeRosterId === btn.dataset.delRoster) state.activeRosterId = '';
        renderSavedRostersList();
        populateUploadRosterSelect();
      });
    });
  }

  async function handleRosterFileImport(file, inlineOnUpload = false) {
    const defSec = inlineOnUpload ? ($('#meta-section').value.trim()) : ($('#roster-section').value.trim());
    showLoading('جاري قراءة قائمة الطلبة...', 'استخراج الأسماء والتسلسلات من الملف');
    try {
      const res = await window.RosterManager.parseRosterFile(file, defSec);
      if (inlineOnUpload) {
        if (!res.students.length) {
          showToast(res.warning || 'لم يتم العثور على أسماء في الملف');
          return;
        }
        const saved = window.RosterManager.saveRoster({
          title: file.name.replace(/\.[^.]+$/, ''),
          model: state.model,
          lang: state.lang,
          subject: $('#meta-subject').value.trim(),
          section: defSec,
          date: $('#meta-date').value || state.meta.date,
          students: res.students
        });
        state.activeRosterId = saved.id;
        populateUploadRosterSelect();
        const { matchedCount } = rematchAllBarcodes();
        showToast(`تم استيراد ${res.students.length} طالب ومطابقة ${matchedCount} أوراق!`);
      } else {
        state.rosterDraft = res.students;
        renderRosterTable();
        if (res.students.length) {
          showRosterAlert(res.warning || `تم استخراج ${res.students.length} طالب بنجاح من «${file.name}».`, Boolean(res.warning));
        } else {
          showRosterAlert(res.warning || 'لم يتم العثور على أسماء في الملف.', true);
        }
      }
    } catch (err) {
      if (inlineOnUpload) showToast(err.message || 'تعذر قراءة ملف القائمة');
      else showRosterAlert(err.message || 'تعذر قراءة ملف القائمة', true);
    } finally {
      hideLoading();
    }
  }

  function saveRosterFromModal() {
    syncRosterDraftFromTable();
    if (!state.rosterDraft.length) {
      showToast('أضف أسماء الطلبة أولاً');
      return null;
    }
    const model = Number($('#roster-model').value);
    const lang = $('#roster-lang').value === 'ar' ? 'ar' : 'en';
    const subject = $('#roster-subject').value.trim();
    const section = $('#roster-section').value.trim();
    const date = $('#roster-date').value || new Date().toISOString().slice(0, 10);

    const saved = window.RosterManager.saveRoster({
      title: `${subject || 'قائمة طلبة'}${section ? ' — شعبة ' + section : ''}`,
      model,
      lang,
      subject,
      section,
      date,
      students: state.rosterDraft
    });
    state.activeRosterId = saved.id;
    renderSavedRostersList();
    populateUploadRosterSelect();
    return saved;
  }

  async function generatePersonalizedSheetsPDF() {
    const saved = saveRosterFromModal();
    if (!saved) return;

    showLoading('جاري تصميم أوراق الإجابة للطباعة...', `إعداد ${saved.students.length} ورقة بأسماء الطلبة والباركود`);
    try {
      const mode = await window.ExportEngine.downloadPersonalizedSheetsPDF({
        questionCount: saved.model,
        lang: saved.lang,
        students: saved.students,
        meta: { subject: saved.subject, section: saved.section, date: saved.date },
        onProgress: (cur, tot, name) => {
          showLoading(`جاري تجهيز ورقة ${cur} من ${tot}...`, name);
        }
      });
      if (mode !== 'cancelled') {
        showToast(`تم إصدار PDF يضم ${saved.students.length} ورقة جاهزة للطباعة والتوزيع وحُفظت القائمة!`);
      }
    } catch (err) {
      console.error(err);
      showToast('حدث خطأ أثناء إنشاء ملف PDF');
    } finally {
      hideLoading();
    }
  }

  // ==================== CUSTOM 4-CORNER CALIBRATION MODAL ====================
  function openCalibrationModal() {
    const target = state.sheets.find((s) => s.analysis && s.analysis.alignedMode !== 'auto') || state.sheets[0];
    if (!target || !target.analysis) return;

    state.calibTargetId = target.id;
    const src = target.analysis.sourceCanvas;
    const w = src.width;
    const h = src.height;

    if (state.customGrid && state.customGrid.corners) {
      state.calibCorners = JSON.parse(JSON.stringify(state.customGrid.corners));
      $('#calib-cols').value = String(state.customGrid.columns || (state.model <= 10 ? 1 : 2));
      $('#calib-dir').value = state.customGrid.rtlOptions ? 'rtl' : 'ltr';
    } else {
      state.calibCorners = {
        tl: { x: w * 0.14, y: h * 0.28 },
        tr: { x: w * 0.88, y: h * 0.28 },
        br: { x: w * 0.88, y: h * 0.86 },
        bl: { x: w * 0.14, y: h * 0.86 }
      };
      $('#calib-cols').value = state.model <= 10 ? '1' : '2';
      $('#calib-dir').value = state.lang === 'ar' ? 'rtl' : 'ltr';
    }

    drawCalibrationCanvas();
    $('#modal-calib').classList.add('open');
  }

  function drawCalibrationCanvas() {
    const target = state.sheets.find((s) => s.id === state.calibTargetId);
    if (!target) return;
    const src = target.analysis.sourceCanvas;
    const canvas = $('#calib-canvas');
    canvas.width = src.width;
    canvas.height = src.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(src, 0, 0);

    const c = state.calibCorners;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    ctx.beginPath();
    ctx.rect(0, 0, canvas.width, canvas.height);
    ctx.moveTo(c.tl.x, c.tl.y);
    ctx.lineTo(c.bl.x, c.bl.y);
    ctx.lineTo(c.br.x, c.br.y);
    ctx.lineTo(c.tr.x, c.tr.y);
    ctx.closePath();
    ctx.fill('evenodd');

    ctx.strokeStyle = '#D4AF37';
    ctx.lineWidth = Math.max(4, canvas.width * 0.004);
    ctx.beginPath();
    ctx.moveTo(c.tl.x, c.tl.y);
    ctx.lineTo(c.tr.x, c.tr.y);
    ctx.lineTo(c.br.x, c.br.y);
    ctx.lineTo(c.bl.x, c.bl.y);
    ctx.closePath();
    ctx.stroke();

    const grid = window.SheetTemplate.buildCustomGrid(state.model, c, {
      columns: Number($('#calib-cols').value),
      rtlOptions: $('#calib-dir').value === 'rtl',
      lang: state.lang
    });
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.85)';
    ctx.lineWidth = Math.max(2, canvas.width * 0.002);
    grid.questions.forEach((q) => {
      q.options.forEach((o) => {
        ctx.beginPath();
        ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2);
        ctx.stroke();
      });
    });

    const handleR = Math.max(22, canvas.width * 0.025);
    ['tl', 'tr', 'br', 'bl'].forEach((k) => {
      const pt = c[k];
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, handleR, 0, Math.PI * 2);
      ctx.fillStyle = '#D4AF37';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#09090B';
      ctx.stroke();
    });
  }

  function setupCalibrationDrag() {
    const canvas = $('#calib-canvas');
    function getPt(e) {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) / rect.width) * canvas.width,
        y: ((e.clientY - rect.top) / rect.height) * canvas.height
      };
    }
    canvas.addEventListener('pointerdown', (e) => {
      if (!state.calibCorners) return;
      const pt = getPt(e);
      let bestKey = null;
      let bestDist = Infinity;
      const hitRadius = Math.max(55, canvas.width * 0.065);
      ['tl', 'tr', 'br', 'bl'].forEach((k) => {
        const d = Math.hypot(pt.x - state.calibCorners[k].x, pt.y - state.calibCorners[k].y);
        if (d < bestDist && d < hitRadius) { bestDist = d; bestKey = k; }
      });
      if (bestKey) { state.calibDragKey = bestKey; canvas.setPointerCapture(e.pointerId); }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!state.calibDragKey) return;
      const pt = getPt(e);
      state.calibCorners[state.calibDragKey] = {
        x: Math.max(0, Math.min(canvas.width, pt.x)),
        y: Math.max(0, Math.min(canvas.height, pt.y))
      };
      drawCalibrationCanvas();
    });
    const endDrag = () => { state.calibDragKey = null; };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
  }

  // ==================== HISTORY ====================
  function getHistory() {
    try { return JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY) || '[]'); } catch { return []; }
  }

  function saveCurrentSession() {
    if (!state.sheets.length) return;
    const sorted = getSortedSheets();
    const history = getHistory();
    const stats = window.ExportEngine.computeStats(sorted, state.model);
    const entry = {
      id: uid(),
      savedAt: new Date().toISOString(),
      model: state.model,
      lang: state.lang,
      meta: { ...state.meta },
      answerKey: { ...state.answerKey },
      stats,
      rows: sorted.map((s, idx) => ({
        serial: s.serial || (idx + 1),
        studentName: s.studentName,
        section: s.section || state.meta.section,
        subject: s.subject || state.meta.subject,
        grade: {
          score: s.grade.score,
          maxScore: s.grade.maxScore,
          percentage: s.grade.percentage,
          correctCount: s.grade.correctCount,
          wrongCount: s.grade.wrongCount,
          blankCount: s.grade.blankCount,
          doubleCount: s.grade.doubleCount,
          details: s.grade.details.map((d) => ({
            q: d.q, correctAns: d.correctAns, detected: d.detected, status: d.status, points: d.points
          }))
        }
      }))
    };
    history.unshift(entry);
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history.slice(0, 20)));
      showToast('تم حفظ التقرير في سجل الهاتف بنجاح');
    } catch {
      showToast('مساحة التخزين ممتلئة، تعذر الحفظ في السجل');
    }
  }

  function openHistoryModal() {
    const history = getHistory();
    const body = $('#history-body');
    if (!history.length) {
      body.innerHTML = '<div class="empty-state">لا توجد تقارير محفوظة بعد.</div>';
    } else {
      body.innerHTML = history.map((item) => `
        <div class="history-item">
          <div style="min-width:0;flex:1;">
            <div style="font-weight:700;color:var(--gold-light);font-size:0.92rem;">${escapeHtml(item.meta.subject || 'امتحان MCQ')} — ${formatModelLabel(item.model)} (${item.lang === 'ar' ? 'أبجد' : 'ABCD'})</div>
            <div style="font-size:0.76rem;color:var(--text-secondary);margin-top:2px;">${item.stats.count} أوراق · متوسط ${item.stats.avg}/${item.model} · ${escapeHtml(item.meta.date || '')}</div>
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-dark btn-sm" data-hist-pdf="${item.id}">PDF</button>
            <button type="button" class="btn btn-dark btn-sm" data-hist-doc="${item.id}">Word</button>
            <button type="button" class="mini-icon-btn danger" data-hist-del="${item.id}" title="حذف">✕</button>
          </div>
        </div>
      `).join('');

      body.querySelectorAll('[data-hist-pdf]').forEach((b) => {
        b.addEventListener('click', async () => {
          const item = history.find((h) => h.id === b.dataset.histPdf);
          if (!item) return;
          showLoading('جاري إنشاء ملف PDF...');
          try {
            await window.ExportEngine.downloadReportPDF({
              rows: item.rows, meta: item.meta, questionCount: item.model, lang: item.lang || 'en', answerKey: item.answerKey, includeBreakdown: true
            });
          } finally { hideLoading(); }
        });
      });

      body.querySelectorAll('[data-hist-doc]').forEach((b) => {
        b.addEventListener('click', async () => {
          const item = history.find((h) => h.id === b.dataset.histDoc);
          if (!item) return;
          showLoading('جاري إنشاء ملف Word (.docx)...');
          try {
            await window.ExportEngine.downloadReportDOCX({
              rows: item.rows, meta: item.meta, questionCount: item.model, lang: item.lang || 'en', answerKey: item.answerKey, includeBreakdown: true
            });
          } finally { hideLoading(); }
        });
      });

      body.querySelectorAll('[data-hist-del]').forEach((b) => {
        b.addEventListener('click', () => {
          const next = history.filter((h) => h.id !== b.dataset.histDel);
          localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
          openHistoryModal();
        });
      });
    }
    $('#modal-history').classList.add('open');
  }

  // ==================== EXPORT TRIGGERS ====================
  async function handleExport(kind) {
    syncMetaFromInputs();
    const sorted = getSortedSheets();
    const includeBreakdown = $('#chk-include-breakdown').checked;
    const label = kind === 'pdf' ? 'PDF' : 'Word (.docx)';
    showLoading(`جاري تجهيز التقرير بصيغة ${label}...`, 'ترتيب الأسماء والتسلسلات وتنسيق اللغة العربية');
    try {
      const payload = {
        rows: sorted.map((s, idx) => ({
          serial: s.serial || (idx + 1),
          studentName: s.studentName,
          section: s.section || state.meta.section,
          subject: s.subject || state.meta.subject,
          grade: s.grade
        })),
        meta: state.meta,
        questionCount: state.model,
        lang: state.lang,
        answerKey: state.answerKey,
        includeBreakdown
      };
      const mode = kind === 'pdf'
        ? await window.ExportEngine.downloadReportPDF(payload)
        : await window.ExportEngine.downloadReportDOCX(payload);

      if (mode !== 'cancelled') showToast(`تم تجهيز ملف ${label} بنجاح`);
    } catch (err) {
      console.error(err);
      showToast(`تعذر إنشاء ملف ${label}، حاول مرة أخرى`);
    } finally {
      hideLoading();
    }
  }

  // ==================== EVENT BINDING ====================
  function bindEvents() {
    $('#meta-date').value = state.meta.date;

    // Home language toggle
    $('#home-lang-en').addEventListener('click', () => setHomeLang('en'));
    $('#home-lang-ar').addEventListener('click', () => setHomeLang('ar'));

    // Model cards
    $$('.model-card').forEach((card) => {
      card.addEventListener('click', () => selectModel(card.dataset.model));
    });

    // Back & Stepper
    $('#btn-back').addEventListener('click', () => {
      const idx = STEP_ORDER.indexOf(state.screen);
      if (idx > 0) goTo(STEP_ORDER[idx - 1]);
    });
    $$('.step-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        const target = pill.dataset.step;
        if (target === 'home') goTo('home');
        else if (target === 'upload') goTo('upload');
        else if (target === 'key' && state.sheets.length > 0) goTo('key');
        else if (target === 'results' && state.sheets.some((s) => s.grade)) goTo('results');
      });
    });

    // Metadata
    $('#meta-subject').addEventListener('input', syncMetaFromInputs);
    $('#meta-section').addEventListener('input', syncMetaFromInputs);
    $('#meta-date').addEventListener('change', syncMetaFromInputs);

    // Inline roster matching on Upload screen
    $('#upload-roster-select').addEventListener('change', (e) => {
      state.activeRosterId = e.target.value;
      rematchAllBarcodes();
    });
    $('#btn-upload-roster-inline').addEventListener('click', () => $('#input-upload-roster').click());
    $('#input-upload-roster').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleRosterFileImport(file, true);
      e.target.value = '';
    });
    $('#btn-rematch-barcodes').addEventListener('click', () => {
      const { matchedCount, barcodeCount } = rematchAllBarcodes();
      showToast(barcodeCount ? `تمت مطابقة ${matchedCount} من ${barcodeCount} ورقة بالباركود` : 'لا توجد أوراق مزودة بباركود حالياً');
    });

    // Sheet upload buttons
    $('#btn-upload-pdf').addEventListener('click', () => { syncMetaFromInputs(); $('#input-pdf').click(); });
    $('#btn-upload-images').addEventListener('click', () => { syncMetaFromInputs(); $('#input-images').click(); });
    $('#btn-upload-camera').addEventListener('click', () => { syncMetaFromInputs(); $('#input-camera').click(); });
    $('#input-pdf').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) importPdfFile(file);
      e.target.value = '';
    });
    $('#input-images').addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length) importImageFiles(e.target.files);
      e.target.value = '';
    });
    $('#input-camera').addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length) importImageFiles(e.target.files);
      e.target.value = '';
    });
    $('#btn-load-demo').addEventListener('click', loadDemoSheets);
    $('#btn-to-key').addEventListener('click', () => { syncMetaFromInputs(); goTo('key'); });

    // Answer key actions
    $('#btn-clear-key').addEventListener('click', () => {
      state.answerKey = {};
      $('#quick-key-input').value = '';
      renderAnswerKey();
    });
    $('#btn-apply-quick-key').addEventListener('click', applyQuickKey);
    $('#quick-key-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') applyQuickKey(); });
    $('#btn-key-back-upload').addEventListener('click', () => goTo('upload'));
    $('#btn-run-grading').addEventListener('click', runGradingWorkflow);

    // Results actions & sorting
    $$('.sort-pill').forEach((p) => {
      p.addEventListener('click', () => {
        state.sortBy = p.dataset.sort;
        renderResults();
      });
    });
    $('#threshold-slider').addEventListener('input', (e) => {
      const pct = Number(e.target.value);
      state.threshold = pct / 100;
      $('#threshold-val').textContent = `${pct}%`;
      gradeAllSheets();
      renderResults();
    });
    $('#btn-export-pdf').addEventListener('click', () => handleExport('pdf'));
    $('#btn-export-docx').addEventListener('click', () => handleExport('docx'));
    $('#btn-edit-key-from-results').addEventListener('click', () => goTo('key'));
    $('#btn-new-exam').addEventListener('click', () => goTo('home'));
    $('#btn-save-session').addEventListener('click', saveCurrentSession);

    // Inspect modal
    $('#btn-close-inspect').addEventListener('click', () => $('#modal-inspect').classList.remove('open'));
    $('#btn-save-inspect').addEventListener('click', saveInspectModal);

    // Roster Generator modal
    $('#btn-open-roster').addEventListener('click', openRosterModal);
    $('#btn-close-roster').addEventListener('click', () => $('#modal-roster').classList.remove('open'));
    $('#btn-pick-roster-file').addEventListener('click', () => $('#input-roster-file').click());
    $('#input-roster-file').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleRosterFileImport(file, false);
      e.target.value = '';
    });
    $('#btn-parse-paste').addEventListener('click', () => {
      const txt = $('#roster-paste').value;
      const list = window.RosterManager.parsePlainText(txt, $('#roster-section').value.trim());
      if (!list.length) { showToast('الصق اسم طالب واحد على الأقل'); return; }
      state.rosterDraft = list;
      renderRosterTable();
      showRosterAlert(`تم إدراج ${list.length} طالب من النص الملصق بنجاح.`);
    });
    $('#btn-add-student-row').addEventListener('click', () => {
      syncRosterDraftFromTable();
      const maxS = state.rosterDraft.reduce((m, r) => Math.max(m, Number(r.serial) || 0), 0);
      state.rosterDraft.push({ serial: maxS + 1, name: '', section: $('#roster-section').value.trim() });
      renderRosterTable();
    });
    $('#btn-clear-roster').addEventListener('click', () => {
      state.rosterDraft = [];
      $('#roster-paste').value = '';
      showRosterAlert('');
      renderRosterTable();
    });
    $('#btn-save-roster-only').addEventListener('click', () => {
      const saved = saveRosterFromModal();
      if (saved) showToast(`تم حفظ قائمة «${saved.title}» (${saved.students.length} طالب)`);
    });
    $('#btn-generate-personalized-pdf').addEventListener('click', generatePersonalizedSheetsPDF);

    // Templates modal (all 6 blank templates!)
    $('#btn-open-templates').addEventListener('click', () => $('#modal-templates').classList.add('open'));
    $('#btn-close-templates').addEventListener('click', () => $('#modal-templates').classList.remove('open'));
    $('#btn-templates-to-roster').addEventListener('click', () => {
      $('#modal-templates').classList.remove('open');
      openRosterModal();
    });
    $$('[data-print-tpl]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const count = Number(btn.dataset.printTpl);
        const tplLang = btn.dataset.tplLang === 'ar' ? 'ar' : 'en';
        const subj = $('#tpl-subject').value.trim();
        showLoading(`جاري إنشاء نموذج (${count}) — ${formatChoiceDesc(tplLang)}...`, 'ملف PDF جاهز للطباعة بدقة A4');
        try {
          await window.ExportEngine.downloadBubbleSheetPDF(count, {
            lang: tplLang,
            subject: subj,
            date: new Date().toISOString().slice(0, 10)
          });
          showToast('تم تجهيز نموذج الببل شيت للطباعة');
        } finally { hideLoading(); }
      });
    });

    // Calibration modal
    $('#btn-open-calibration').addEventListener('click', openCalibrationModal);
    $('#btn-close-calib').addEventListener('click', () => $('#modal-calib').classList.remove('open'));
    $('#btn-close-calib-2').addEventListener('click', () => $('#modal-calib').classList.remove('open'));
    $('#calib-cols').addEventListener('change', drawCalibrationCanvas);
    $('#calib-dir').addEventListener('change', drawCalibrationCanvas);
    $('#btn-apply-calib').addEventListener('click', () => {
      state.customGrid = {
        corners: JSON.parse(JSON.stringify(state.calibCorners)),
        columns: Number($('#calib-cols').value),
        rtlOptions: $('#calib-dir').value === 'rtl'
      };
      gradeAllSheets();
      renderResults();
      $('#modal-calib').classList.remove('open');
      showToast('تم اعتماد المعايرة وإعادة تصحيح الأوراق');
    });
    setupCalibrationDrag();

    // History modal
    $('#btn-open-history').addEventListener('click', openHistoryModal);
    $('#btn-close-history').addEventListener('click', () => $('#modal-history').classList.remove('open'));

    // Close modals on backdrop tap
    $$('.modal-backdrop').forEach((bd) => {
      bd.addEventListener('click', (e) => {
        if (e.target === bd) bd.classList.remove('open');
      });
    });
  }

  // ==================== LOGIN GATE (v5 — Google Email + App Access Code) ====================
  const AUTH_STORAGE_KEY = 'dr_rafid_mcq_auth_v5';
  const AUTH_OLD_KEY_V4 = 'dr_rafid_mcq_auth_v4';
  const AUTH_SALT = 'DrRafidMCQ::v4::2026';
  const AUTH_PASS_HASH = '63794e5cc2d0a9538be88404186c68578a7f699883bdcbb9b52267d0f5b465e5';

  async function sha256Hex(str) {
    const data = new TextEncoder().encode(str);
    const hashBuf = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
  }

  function deriveDisplayName(email, customName) {
    const trimmed = String(customName || '').trim();
    if (trimmed) return trimmed;
    const prefix = String(email || '').split('@')[0] || 'Account';
    return prefix.replace(/[._-]+/g, ' ').trim();
  }

  function getSavedSession() {
    try {
      const raw = localStorage.getItem(AUTH_STORAGE_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (obj && obj.token === AUTH_PASS_HASH && isValidEmail(obj.email)) {
        return obj;
      }
      return null;
    } catch {
      return null;
    }
  }

  function renderAccountBar(session) {
    if (!session) return;
    const name = deriveDisplayName(session.email, session.displayName);
    const initial = (name.replace(/^Dr\.?\s*/i, '').trim()[0] || session.email[0] || 'G').toUpperCase();
    const avatarEl = $('#account-avatar');
    const nameEl = $('#account-display-name');
    const emailEl = $('#account-email');
    if (avatarEl) avatarEl.textContent = initial;
    if (nameEl) nameEl.textContent = name;
    if (emailEl) emailEl.textContent = session.email;
  }

  function showAppShell(session) {
    renderAccountBar(session);
    $('#login-gate').classList.add('hidden');
    $('#app-shell').classList.remove('hidden');
  }

  function lockApp() {
    try {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      localStorage.removeItem(AUTH_OLD_KEY_V4);
      sessionStorage.removeItem(AUTH_OLD_KEY_V4);
    } catch {
      // ignore storage errors
    }
    $('#login-password').value = '';
    $('#login-error').classList.add('hidden');
    $('#app-shell').classList.add('hidden');
    $('#login-gate').classList.remove('hidden');
    goTo('home');
    setTimeout(() => $('#login-email').focus(), 60);
    showToast('تم تسجيل الخروج بنجاح');
  }

  function initAuthGate() {
    const form = $('#login-form');
    const emailInp = $('#login-email');
    const nameInp = $('#login-display-name');
    const pwInp = $('#login-password');
    const errEl = $('#login-error');
    const card = form.closest('.login-card') || form;

    // Show/hide app access code toggle
    $('#btn-toggle-pw').addEventListener('click', () => {
      const isHidden = pwInp.type === 'password';
      pwInp.type = isHidden ? 'text' : 'password';
      $('#eye-icon-show').classList.toggle('hidden', isHidden);
      $('#eye-icon-hide').classList.toggle('hidden', !isHidden);
    });

    // Wire both logout buttons (top account bar + bottom home button)
    ['#btn-logout', '#btn-logout-top'].forEach((sel) => {
      const btn = $(sel);
      if (btn) btn.addEventListener('click', lockApp);
    });

    // Stay signed in permanently until user explicitly logs out
    const existing = getSavedSession();
    if (existing) {
      showAppShell(existing);
    } else {
      setTimeout(() => emailInp.focus(), 100);
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errEl.classList.add('hidden');

      const email = emailInp.value.trim().toLowerCase();
      const displayName = nameInp.value.trim();
      const rawPass = pwInp.value;

      if (!isValidEmail(email)) {
        errEl.textContent = 'يرجى إدخال بريد إلكتروني صحيح (مثال: name@gmail.com)';
        errEl.classList.remove('hidden');
        emailInp.focus();
        return;
      }

      if (!rawPass) {
        errEl.textContent = 'يرجى إدخال رمز الدخول الخاص بالتطبيق';
        errEl.classList.remove('hidden');
        pwInp.focus();
        return;
      }

      try {
        const pHash = await sha256Hex(`${AUTH_SALT}:p:${rawPass}`);
        if (pHash === AUTH_PASS_HASH) {
          const session = {
            email,
            displayName: deriveDisplayName(email, displayName),
            token: AUTH_PASS_HASH,
            signedInAt: new Date().toISOString()
          };
          try {
            localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
            localStorage.removeItem(AUTH_OLD_KEY_V4);
          } catch {
            // ignore storage errors
          }
          pwInp.value = '';
          showAppShell(session);
          showToast(`أهلاً بك ${session.displayName}`);
        } else {
          errEl.textContent = 'رمز الدخول الخاص بالتطبيق غير صحيح';
          errEl.classList.remove('hidden');
          card.classList.remove('shake');
          void card.offsetWidth;
          card.classList.add('shake');
          pwInp.focus();
          pwInp.select();
        }
      } catch (err) {
        errEl.textContent = 'تعذر التحقق على هذا المتصفح، افتح الرابط عبر HTTPS';
        errEl.classList.remove('hidden');
      }
    });
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    setHomeLang('en');
    bindEvents();
    initAuthGate();
    registerServiceWorker();
  });
})();
