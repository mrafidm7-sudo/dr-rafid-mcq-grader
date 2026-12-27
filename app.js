/**
 * Main Application Controller — Dr. MOHAMMED RAFID MCQ Grader (PWA)
 */
(function () {
  'use strict';

  // Configure bundled PDF.js worker for offline & iOS compatibility
  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = './lib/pdf.worker.min.js';
  }

  const HISTORY_STORAGE_KEY = 'dr_rafid_mcq_history_v1';

  const state = {
    screen: 'home',
    model: 10, // 10, 20, or 25
    meta: {
      subject: '',
      section: '',
      date: new Date().toISOString().slice(0, 10)
    },
    sheets: [], // { id, fileName, dataUrl, rotation, studentName, section, subject, analysis, overrides, grade }
    answerKey: {}, // { 1: 'A', ... }
    threshold: 0.28,
    customGrid: null, // { corners: {tl,tr,br,bl}, columns, rtlOptions }
    inspectingId: null,
    inspectTempOverrides: {},
    calibTargetId: null,
    calibCorners: null,
    calibDragKey: null
  };

  // DOM helpers
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  let toastTimer = null;
  function showToast(msg, ms = 2800) {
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

  function formatModelLabel(n) {
    return n === 10 ? '10 أسئلة' : `${n} سؤالاً`;
  }

  function uid() {
    return 'sh_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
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
    $('#topbar-model-badge').textContent = formatModelLabel(state.model);

    const curIdx = STEP_ORDER.indexOf(screen);
    $$('.step-pill').forEach((pill) => {
      const idx = STEP_ORDER.indexOf(pill.dataset.step);
      pill.classList.toggle('active', idx === curIdx);
      pill.classList.toggle('done', idx < curIdx);
    });

    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (screen === 'upload') renderSheets();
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

  // ==================== FILE IMPORT (PDF / IMAGES / CAMERA) ====================
  async function importPdfFile(file) {
    if (!window.pdfjsLib) {
      showToast('مكتبة قراءة PDF غير متاحة حالياً');
      return;
    }
    showLoading('جاري قراءة ملف PDF...', 'يتم تحويل جميع الصفحات للمعالجة البصرية');
    try {
      const buf = await file.arrayBuffer();
      const pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
      const total = pdf.numPages;

      for (let p = 1; p <= total; p++) {
        showLoading(`جاري استخراج صفحة ${p} من ${total}...`, 'تحضير ورقة الببل شيت للتصحيح');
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

        state.sheets.push({
          id: uid(),
          fileName: `${file.name} — ص${p}`,
          dataUrl,
          rotation: 0,
          studentName: `طالب ${state.sheets.length + 1}`,
          section: state.meta.section || '',
          subject: state.meta.subject || '',
          analysis,
          overrides: {},
          grade: null
        });
      }

      renderSheets();
      showToast(`تم إدراج ${total} ورقة من ملف PDF بنجاح`);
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
        showLoading(`تحليل الصورة ${i + 1} من ${files.length}...`, 'البحث عن علامات المحاذاة في الزوايا');
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        const analysis = await window.OMREngine.analyzeSheetImage(dataUrl, 0);
        state.sheets.push({
          id: uid(),
          fileName: file.name || `صورة ${state.sheets.length + 1}`,
          dataUrl,
          rotation: 0,
          studentName: `طالب ${state.sheets.length + 1}`,
          section: state.meta.section || '',
          subject: state.meta.subject || '',
          analysis,
          overrides: {},
          grade: null
        });
        added++;
      }
      renderSheets();
      showToast(`تم إدراج ${added} ورقة بنجاح`);
    } catch (err) {
      console.error(err);
      showToast('حدث خطأ أثناء قراءة إحدى الصور');
    } finally {
      hideLoading();
    }
  }

  /**
   * Generates 4 realistic skewed student sheets showcasing correct, wrong, blank (=0), and double-shaded (=0) marks.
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

    showLoading('جاري إنشاء أوراق تجريبية ممسوحة...', 'لتجربة دقة القراءة والتصحيح والتصدير فوراً');
    try {
      const n = state.model;
      const opts = ['A', 'B', 'C', 'D'];
      const demoKey = {};
      for (let q = 1; q <= n; q++) {
        demoKey[q] = opts[(q * 3 + 1) % 4];
      }
      state.answerKey = demoKey;

      const buildMarks = (modifier) => {
        const marks = {};
        for (let q = 1; q <= n; q++) {
          marks[q] = modifier(q, demoKey[q], opts);
        }
        return marks;
      };

      const wrongOf = (k) => opts[(opts.indexOf(k) + 1) % 4];
      const otherOf = (k) => opts[(opts.indexOf(k) + 2) % 4];

      const students = [
        {
          name: 'زينب محمد جاسم',
          section: 'A',
          studentId: '2026-101',
          rotateDeg: 1.5,
          paperTint: 'rgba(245, 243, 236, 0.35)',
          marks: buildMarks((q, k) => k) // 100% perfect score
        },
        {
          name: 'علي حسن كريم',
          section: 'A',
          studentId: '2026-102',
          rotateDeg: -1.8,
          paperTint: 'rgba(240, 240, 238, 0.3)',
          marks: buildMarks((q, k) => (q === 3 || (n >= 20 && q === 14) ? wrongOf(k) : k))
        },
        {
          name: 'مصطفى عادل حسين',
          section: 'B',
          studentId: '2026-205',
          rotateDeg: 2.0,
          paperTint: 'rgba(248, 246, 240, 0.3)',
          // Showcases BOTH blank (0) and double-shaded (0) explicitly!
          marks: buildMarks((q, k) => {
            if (q === 2 || (n >= 20 && q === 17)) return null; // Blank => 0
            if (q === 5 || (n >= 25 && q === 22)) return [k, otherOf(k)]; // Double-shaded => 0
            if (q === 8) return wrongOf(k); // Wrong => 0
            return k;
          })
        },
        {
          name: 'نور الهدى طارق',
          section: 'B',
          studentId: '2026-211',
          rotateDeg: -1.1,
          paperTint: 'rgba(242, 240, 235, 0.28)',
          marks: buildMarks((q, k) => {
            if (q % 4 === 0) return wrongOf(k);
            if (q === 7) return null; // Blank => 0
            if (q === 9) return [wrongOf(k), otherOf(k)]; // Double-shaded => 0
            return k;
          })
        }
      ];

      state.sheets = [];
      for (const st of students) {
        const dataUrl = window.SheetTemplate.createDemoSheetDataUrl(n, {
          name: st.name,
          section: st.section,
          subject: state.meta.subject,
          studentId: st.studentId,
          date: state.meta.date,
          rotateDeg: st.rotateDeg,
          paperTint: st.paperTint,
          marks: st.marks,
          jitter: true
        });
        const analysis = await window.OMREngine.analyzeSheetImage(dataUrl, 0);
        state.sheets.push({
          id: uid(),
          fileName: `نموذج_${st.studentId}.jpg`,
          dataUrl,
          rotation: 0,
          studentName: st.name,
          section: st.section,
          subject: state.meta.subject,
          analysis,
          overrides: {},
          grade: null
        });
      }

      renderSheets();
      showToast('تم تحميل 4 أوراق تجريبية مع مفتاح حل جاهز (تشمل: فارغ ومزدوج وصحيح وخاطئ)');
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
      const badgeClass = isAuto ? 'ok' : 'warn';
      const badgeText = isAuto ? 'محاذاة آلية' : 'خارجية';

      card.innerHTML = `
        <div class="sheet-thumb-img">
          <img src="${sheet.dataUrl}" alt="${sheet.fileName}" style="transform: rotate(${sheet.rotation}deg);">
          <span class="sheet-thumb-badge ${badgeClass}">${badgeText}</span>
        </div>
        <div class="sheet-thumb-foot">
          <span class="sheet-thumb-name" title="${sheet.fileName}">${idx + 1}. ${sheet.studentName}</span>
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
        showLoading('جاري إعادة محاذاة الورقة...');
        try {
          sh.analysis = await window.OMREngine.analyzeSheetImage(sh.dataUrl, sh.rotation);
          renderSheets();
        } finally {
          hideLoading();
        }
      });
    });
  }

  // ==================== ANSWER KEY ====================
  function renderAnswerKey() {
    const n = state.model;
    $('#key-model-text').textContent = formatModelLabel(n);
    $('#key-total-score').textContent = `الدرجة الكلية: ${n}`;

    const list = $('#key-list');
    list.innerHTML = '';

    for (let q = 1; q <= n; q++) {
      const selected = state.answerKey[q] || '';
      const row = document.createElement('div');
      row.className = 'key-row';
      row.dataset.q = String(q);

      const buttons = ['A', 'B', 'C', 'D'].map((opt) => `
        <button type="button" class="bubble-btn ${selected === opt ? 'selected' : ''}" data-q="${q}" data-opt="${opt}">${opt}</button>
      `).join('');

      row.innerHTML = `
        <div class="key-qnum">س ${q}</div>
        <div class="key-options">${buttons}</div>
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
    const raw = $('#quick-key-input').value.toUpperCase().replace(/[^ABCD]/g, '');
    if (!raw.length) {
      showToast('أدخل أحرف الإجابات الصحيحة (A, B, C, D)');
      return;
    }
    const max = Math.min(raw.length, state.model);
    for (let i = 0; i < max; i++) {
      state.answerKey[i + 1] = raw[i];
    }
    renderAnswerKey();
    showToast(`تم تعبئة ${max} إجابة تلقائياً`);
  }

  // ==================== GRADING ENGINE EXECUTION ====================
  function gradeAllSheets() {
    state.sheets.forEach((sheet) => {
      const isAuto = sheet.analysis && sheet.analysis.alignedMode === 'auto';
      const canvas = isAuto ? sheet.analysis.alignedCanvas : sheet.analysis.sourceCanvas;
      const useCustom = !isAuto && state.customGrid;
      sheet.grade = window.OMREngine.gradeSheetCanvas(canvas, state.model, state.answerKey, {
        threshold: state.threshold,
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

    showLoading('جاري تصحيح أوراق الامتحان بدقة...', `تطبيق قواعد التظليل الصارمة على ${state.sheets.length} ورقة`);
    await new Promise((r) => setTimeout(r, 120));
    try {
      gradeAllSheets();
      goTo('results');
      showToast('اكتمل التصحيح بنجاح! اضغط على أي طالب للمراجعة البصرية.');
    } finally {
      hideLoading();
    }
  }

  // ==================== RESULTS VIEW ====================
  function renderResults() {
    const stats = window.ExportEngine.computeStats(state.sheets, state.model);
    $('#stat-count').textContent = stats.count;
    $('#stat-avg').textContent = `${stats.avg}/${state.model}`;
    $('#stat-max').textContent = stats.max;
    $('#stat-pass').textContent = `${stats.passRate}%`;
    $('#stat-pass').className = 'stat-value ' + (stats.passRate >= 50 ? 'success' : 'danger');

    // Warn if any sheet is non-calibrated & no custom grid yet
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

    state.sheets.forEach((sheet, idx) => {
      const g = sheet.grade;
      if (!g) return;
      const passed = g.percentage >= 50;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'result-card';
      btn.innerHTML = `
        <div class="score-ring ${passed ? 'pass' : 'fail'}">
          <strong>${g.score}</strong>
          <span>من ${state.model}</span>
        </div>
        <div class="result-meta">
          <div class="result-name">${idx + 1}. ${escapeHtml(sheet.studentName || `طالب ${idx + 1}`)}</div>
          <div class="result-sub">الشعبة: ${escapeHtml(sheet.section || state.meta.section || '—')} · ${escapeHtml(sheet.subject || state.meta.subject || '—')} · ${window.ExportEngine.getGradeLabel(g.percentage)}</div>
          <div class="chip-row">
            <span class="chip ok">صحيح: ${g.correctCount}</span>
            <span class="chip err">خطأ: ${g.wrongCount}</span>
            <span class="chip blank">متروك: ${g.blankCount}</span>
            <span class="chip dbl">مزدوج: ${g.doubleCount}</span>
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

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ==================== INSPECT / VISUAL AUDIT MODAL ====================
  function openInspectModal(sheetId) {
    const sheet = state.sheets.find((s) => s.id === sheetId);
    if (!sheet || !sheet.grade) return;

    state.inspectingId = sheetId;
    state.inspectTempOverrides = { ...sheet.overrides };

    $('#inspect-title').textContent = `مراجعة ورقة: ${sheet.studentName}`;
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
    const tempGrade = window.OMREngine.gradeSheetCanvas(baseCanvas, state.model, state.answerKey, {
      threshold: state.threshold,
      customGrid: !isAuto && state.customGrid ? state.customGrid : null,
      overrides: state.inspectTempOverrides
    });

    window.OMREngine.drawVerificationOverlay($('#inspect-canvas'), baseCanvas, tempGrade);
    $('#inspect-score-summary').textContent = `الدرجة: ${tempGrade.score} / ${state.model} (${tempGrade.percentage}%)`;

    const tbody = $('#inspect-q-table tbody');
    tbody.innerHTML = '';

    tempGrade.details.forEach((d) => {
      const tr = document.createElement('tr');
      let readTxt = 'متروك';
      let stChip = '<span class="chip blank">متروك</span>';
      if (d.status === 'correct') {
        readTxt = d.detected[0];
        stChip = '<span class="chip ok">صحيح</span>';
      } else if (d.status === 'wrong') {
        readTxt = d.detected[0];
        stChip = '<span class="chip err">خطأ</span>';
      } else if (d.status === 'double') {
        readTxt = d.detected.join(',');
        stChip = '<span class="chip dbl">مزدوج</span>';
      }

      const curOv = Object.prototype.hasOwnProperty.call(state.inspectTempOverrides, d.q)
        ? state.inspectTempOverrides[d.q]
        : 'auto';

      tr.innerHTML = `
        <td style="font-weight:700;color:var(--gold-light);">${d.q}</td>
        <td style="font-weight:700;">${d.correctAns}</td>
        <td style="direction:ltr;font-weight:700;">${escapeHtml(readTxt)}</td>
        <td>${stChip}</td>
        <td style="font-weight:700;color:${d.points ? '#34D399' : '#FCA5A5'};">${d.points}</td>
        <td>
          <select class="override-select" data-ov-q="${d.q}">
            <option value="auto" ${curOv === 'auto' ? 'selected' : ''}>تلقائي</option>
            <option value="A" ${curOv === 'A' ? 'selected' : ''}>A</option>
            <option value="B" ${curOv === 'B' ? 'selected' : ''}>B</option>
            <option value="C" ${curOv === 'C' ? 'selected' : ''}>C</option>
            <option value="D" ${curOv === 'D' ? 'selected' : ''}>D</option>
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
      sheet.studentName = $('#inspect-name').value.trim() || sheet.studentName;
      sheet.section = $('#inspect-section').value.trim();
      sheet.subject = $('#inspect-subject').value.trim();
      sheet.overrides = { ...state.inspectTempOverrides };
      gradeAllSheets();
      renderResults();
      showToast('تم حفظ تعديلات الطالب وتحديث النتيجة');
    }
    $('#modal-inspect').classList.remove('open');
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
      $('#calib-dir').value = 'ltr';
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
    // Shade outside area gently
    ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
    ctx.beginPath();
    ctx.rect(0, 0, canvas.width, canvas.height);
    ctx.moveTo(c.tl.x, c.tl.y);
    ctx.lineTo(c.bl.x, c.bl.y);
    ctx.lineTo(c.br.x, c.br.y);
    ctx.lineTo(c.tr.x, c.tr.y);
    ctx.closePath();
    ctx.fill('evenodd');

    // Outline quadrilateral
    ctx.strokeStyle = '#D4AF37';
    ctx.lineWidth = Math.max(4, canvas.width * 0.004);
    ctx.beginPath();
    ctx.moveTo(c.tl.x, c.tl.y);
    ctx.lineTo(c.tr.x, c.tr.y);
    ctx.lineTo(c.br.x, c.br.y);
    ctx.lineTo(c.bl.x, c.bl.y);
    ctx.closePath();
    ctx.stroke();

    // Preview estimated bubble centers live!
    const grid = window.SheetTemplate.buildCustomGrid(state.model, c, {
      columns: Number($('#calib-cols').value),
      rtlOptions: $('#calib-dir').value === 'rtl'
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

    // Draw draggable gold handles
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
        if (d < bestDist && d < hitRadius) {
          bestDist = d;
          bestKey = k;
        }
      });
      if (bestKey) {
        state.calibDragKey = bestKey;
        canvas.setPointerCapture(e.pointerId);
      }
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

  // ==================== HISTORY (LOCAL STORAGE) ====================
  function getHistory() {
    try {
      return JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY) || '[]');
    } catch {
      return [];
    }
  }

  function saveCurrentSession() {
    if (!state.sheets.length) return;
    const history = getHistory();
    const stats = window.ExportEngine.computeStats(state.sheets, state.model);
    const entry = {
      id: uid(),
      savedAt: new Date().toISOString(),
      model: state.model,
      meta: { ...state.meta },
      answerKey: { ...state.answerKey },
      stats,
      rows: state.sheets.map((s) => ({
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
            <div style="font-weight:700;color:var(--gold-light);font-size:0.92rem;">${escapeHtml(item.meta.subject || 'امتحان MCQ')} — ${formatModelLabel(item.model)}</div>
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
              rows: item.rows, meta: item.meta, questionCount: item.model, answerKey: item.answerKey, includeBreakdown: true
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
              rows: item.rows, meta: item.meta, questionCount: item.model, answerKey: item.answerKey, includeBreakdown: true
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
    const includeBreakdown = $('#chk-include-breakdown').checked;
    const label = kind === 'pdf' ? 'PDF' : 'Word (.docx)';
    showLoading(`جاري تجهيز التقرير بصيغة ${label}...`, 'تنسيق اللغة العربية والجداول بدقة عالية');
    try {
      const payload = {
        rows: state.sheets.map((s) => ({
          studentName: s.studentName,
          section: s.section || state.meta.section,
          subject: s.subject || state.meta.subject,
          grade: s.grade
        })),
        meta: state.meta,
        questionCount: state.model,
        answerKey: state.answerKey,
        includeBreakdown
      };
      const mode = kind === 'pdf'
        ? await window.ExportEngine.downloadReportPDF(payload)
        : await window.ExportEngine.downloadReportDOCX(payload);

      if (mode !== 'cancelled') {
        showToast(`تم تجهيز ملف ${label} بنجاح`);
      }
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

    // Metadata inputs
    $('#meta-subject').addEventListener('input', syncMetaFromInputs);
    $('#meta-section').addEventListener('input', syncMetaFromInputs);
    $('#meta-date').addEventListener('change', syncMetaFromInputs);

    // Upload buttons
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
    $('#quick-key-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') applyQuickKey();
    });
    $('#btn-key-back-upload').addEventListener('click', () => goTo('upload'));
    $('#btn-run-grading').addEventListener('click', runGradingWorkflow);

    // Results actions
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

    // Templates modal
    $('#btn-open-templates').addEventListener('click', () => $('#modal-templates').classList.add('open'));
    $('#btn-close-templates').addEventListener('click', () => $('#modal-templates').classList.remove('open'));
    $$('[data-print-tpl]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const count = Number(btn.dataset.printTpl);
        const subj = $('#tpl-subject').value.trim();
        showLoading(`جاري إنشاء نموذج الببل شيت (${count})...`, 'ملف PDF جاهز للطباعة بدقة A4');
        try {
          await window.ExportEngine.downloadBubbleSheetPDF(count, {
            subject: subj,
            date: new Date().toISOString().slice(0, 10)
          });
          showToast('تم تجهيز نموذج الببل شيت للطباعة');
        } finally {
          hideLoading();
        }
      });
    });

    // History modal
    $('#btn-open-history').addEventListener('click', openHistoryModal);
    $('#btn-close-history').addEventListener('click', () => $('#modal-history').classList.remove('open'));

    // Close modals when tapping backdrop
    $$('.modal-backdrop').forEach((bd) => {
      bd.addEventListener('click', (e) => {
        if (e.target === bd) bd.classList.remove('open');
      });
    });
  }

  // Register Service Worker for offline iPhone PWA installation
  function registerServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    registerServiceWorker();
  });
})();
