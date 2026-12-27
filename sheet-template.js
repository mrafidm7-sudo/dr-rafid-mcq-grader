/**
 * Unified canonical geometry for calibrated MCQ Bubble Sheets (10, 20, 25 questions).
 * Shared verbatim by:
 *   1. Printable Bubble Sheet generator (PDF / PNG)
 *   2. Computer-Vision OMR scanner (omr.js)
 *   3. Demo sample sheet generator
 *
 * Canonical warped image space: 1240 x 1754 px (A4 aspect ratio 1 : 1.4145).
 * Fiducial square markers sit symmetrically near the 4 corners so perspective
 * homography maps any rotated/skewed scan straight into this exact coordinate space.
 */
(function (global) {
  'use strict';

  const PAGE_W = 1240;
  const PAGE_H = 1754;

  // Fiducial marker centers (inside the page margins for safe scanning & printing)
  const MARKER_SIZE = 54;
  const MARKER_PAD_X = 72;
  const MARKER_PAD_Y = 72;

  const FIDUCIALS = {
    tl: { x: MARKER_PAD_X, y: MARKER_PAD_Y },
    tr: { x: PAGE_W - MARKER_PAD_X, y: MARKER_PAD_Y },
    br: { x: PAGE_W - MARKER_PAD_X, y: PAGE_H - MARKER_PAD_Y },
    bl: { x: MARKER_PAD_X, y: PAGE_H - MARKER_PAD_Y }
  };

  const OPTIONS = ['A', 'B', 'C', 'D'];

  // Student info header crop region in canonical space
  const HEADER_CROP = { x: 110, y: 205, w: 1020, h: 255 };

  /**
   * Returns exact canonical bubble center coordinates for a given exam model (10, 20, or 25).
   * Each entry: { q: 1..N, col: 0|1, options: [{ key: 'A'..'D', x, y, r }] }
   */
  function getLayout(questionCount) {
    const count = Number(questionCount);
    const questions = [];

    if (count === 10) {
      // Single centered generous column — ultra crisp and easy for students to shade
      const bubbleR = 23;
      const optionGap = 112;
      const rowStartY = 635;
      const rowGap = 92;
      const firstBubbleX = 520; // leaves room for question number on left

      for (let i = 0; i < 10; i++) {
        const y = rowStartY + i * rowGap;
        questions.push({
          q: i + 1,
          col: 0,
          labelX: 405,
          y,
          options: OPTIONS.map((key, idx) => ({
            key,
            x: firstBubbleX + idx * optionGap,
            y,
            r: bubbleR
          }))
        });
      }
      return {
        count: 10,
        columns: 1,
        bubbleR,
        headerY: 560,
        colBoxes: [{ x: 300, y: 525, w: 640, h: 1045 }],
        questions
      };
    }

    if (count === 20) {
      // Two balanced columns of 10 questions each
      const bubbleR = 20;
      const optionGap = 86;
      const rowStartY = 640;
      const rowGap = 91;
      const colStarts = [
        { labelX: 165, firstBubbleX: 252, boxX: 112 },
        { labelX: 695, firstBubbleX: 782, boxX: 642 }
      ];

      for (let i = 0; i < 20; i++) {
        const col = i < 10 ? 0 : 1;
        const row = i % 10;
        const cfg = colStarts[col];
        const y = rowStartY + row * rowGap;
        questions.push({
          q: i + 1,
          col,
          labelX: cfg.labelX,
          y,
          options: OPTIONS.map((key, idx) => ({
            key,
            x: cfg.firstBubbleX + idx * optionGap,
            y,
            r: bubbleR
          }))
        });
      }
      return {
        count: 20,
        columns: 2,
        bubbleR,
        headerY: 565,
        colBoxes: [
          { x: 112, y: 525, w: 486, h: 1040 },
          { x: 642, y: 525, w: 486, h: 1040 }
        ],
        questions
      };
    }

    // Default: 25 questions (13 in column 1, 12 in column 2)
    const bubbleR = 19;
    const optionGap = 86;
    const rowStartY = 612;
    const rowGap = 72;
    const colStarts = [
      { labelX: 165, firstBubbleX: 252, boxX: 112 },
      { labelX: 695, firstBubbleX: 782, boxX: 642 }
    ];

    for (let i = 0; i < 25; i++) {
      const col = i < 13 ? 0 : 1;
      const row = col === 0 ? i : i - 13;
      const cfg = colStarts[col];
      const y = rowStartY + row * rowGap;
      questions.push({
        q: i + 1,
        col,
        labelX: cfg.labelX,
        y,
        options: OPTIONS.map((key, idx) => ({
          key,
          x: cfg.firstBubbleX + idx * optionGap,
          y,
          r: bubbleR
        }))
      });
    }
    return {
      count: 25,
      columns: 2,
      bubbleR,
      headerY: 552,
      colBoxes: [
        { x: 112, y: 515, w: 486, h: 1055 },
        { x: 642, y: 515, w: 486, h: 1055 }
      ],
      questions
    };
  }

  /**
   * Computes custom bubble layout from a user-dragged 4-corner grid box.
   * corners: { tl, tr, br, bl } in source image pixel coordinates.
   */
  function buildCustomGrid(questionCount, corners, opts) {
    const count = Number(questionCount);
    const cols = opts.columns || (count <= 10 ? 1 : 2);
    const rtlOptions = Boolean(opts.rtlOptions);
    const keys = rtlOptions ? ['D', 'C', 'B', 'A'] : ['A', 'B', 'C', 'D'];
    const rowsPerCol = Math.ceil(count / cols);

    function lerp(a, b, t) {
      return a + (b - a) * t;
    }

    function bilerp(u, v) {
      const topX = lerp(corners.tl.x, corners.tr.x, u);
      const topY = lerp(corners.tl.y, corners.tr.y, u);
      const botX = lerp(corners.bl.x, corners.br.x, u);
      const botY = lerp(corners.bl.y, corners.br.y, u);
      return { x: lerp(topX, botX, v), y: lerp(topY, botY, v) };
    }

    const colSpanW = Math.hypot(corners.tr.x - corners.tl.x, corners.tr.y - corners.tl.y);
    const colSpanH = Math.hypot(corners.bl.x - corners.tl.x, corners.bl.y - corners.tl.y);
    const colGapRatio = cols === 1 ? 0 : 0.14;
    const singleColW = cols === 1 ? 1 : (1 - colGapRatio) / cols;

    // Estimate appropriate bubble radius from spacing
    const cellW = (colSpanW * singleColW) / 4;
    const cellH = colSpanH / Math.max(rowsPerCol, 1);
    const estimatedR = Math.max(8, Math.min(cellW, cellH) * 0.31);

    const questions = [];
    for (let i = 0; i < count; i++) {
      const col = Math.floor(i / rowsPerCol);
      const row = i % rowsPerCol;
      const uStart = col * (singleColW + colGapRatio);
      const v = rowsPerCol === 1 ? 0.5 : (row + 0.5) / rowsPerCol;

      const options = keys.map((key, kIdx) => {
        const u = uStart + ((kIdx + 0.5) / 4) * singleColW;
        const pt = bilerp(u, v);
        return { key, x: pt.x, y: pt.y, r: estimatedR };
      });
      // Normalize options order A, B, C, D
      options.sort((a, b) => OPTIONS.indexOf(a.key) - OPTIONS.indexOf(b.key));
      questions.push({ q: i + 1, col, options });
    }
    return { count, columns: cols, bubbleR: estimatedR, questions, custom: true, corners };
  }

  /**
   * Renders a crisp, print-ready calibrated bubble sheet onto a canvas.
   * When sampleData is provided, also fills in realistic student handwriting & shaded bubbles
   * so Dr. Mohammed Rafid can immediately test the entire OMR pipeline.
   */
  function drawBubbleSheet(canvas, questionCount, meta, sampleData) {
    const scale = meta && meta.scale ? meta.scale : 1;
    canvas.width = Math.round(PAGE_W * scale);
    canvas.height = Math.round(PAGE_H * scale);
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.scale(scale, scale);

    // Pure white paper background
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);

    // Optional subtle scan paper tint for demo sheets
    if (sampleData && sampleData.paperTint) {
      ctx.fillStyle = sampleData.paperTint;
      ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    }

    // 4 Corner Solid Black Fiducial Alignment Squares
    ctx.fillStyle = '#000000';
    Object.values(FIDUCIALS).forEach((pt) => {
      ctx.fillRect(pt.x - MARKER_SIZE / 2, pt.y - MARKER_SIZE / 2, MARKER_SIZE, MARKER_SIZE);
    });

    // Outer subtle hairline guide
    ctx.strokeStyle = '#D5CEC0';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(108, 128, PAGE_W - 216, PAGE_H - 256);

    // Top Academic Title
    ctx.fillStyle = '#111115';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 34px "Cinzel", Georgia, serif';
    ctx.fillText('Dr. MOHAMMED RAFID', PAGE_W / 2, 112);

    ctx.font = '600 21px "Tajawal", "IBM Plex Sans Arabic", Arial, sans-serif';
    ctx.fillStyle = '#7A5E12';
    const subtitle = `نموذج إجابة الامتحان (Bubble Sheet) — ${questionCount} ${questionCount === 10 ? 'أسئلة' : 'سؤالاً'} · 4 اختيارات`;
    ctx.fillText(subtitle, PAGE_W / 2, 162);

    // Gold divider line
    ctx.strokeStyle = '#B8942A';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(130, 192);
    ctx.lineTo(PAGE_W - 130, 192);
    ctx.stroke();

    // Student Metadata Box
    ctx.fillStyle = '#FAF8F3';
    ctx.fillRect(130, 212, PAGE_W - 260, 224);
    ctx.strokeStyle = '#333338';
    ctx.lineWidth = 2;
    ctx.strokeRect(130, 212, PAGE_W - 260, 224);

    // Horizontal divider inside info box
    ctx.strokeStyle = '#C9C2B2';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(130, 286);
    ctx.lineTo(PAGE_W - 130, 286);
    ctx.moveTo(130, 360);
    ctx.lineTo(PAGE_W - 130, 360);
    // Vertical split for lower rows
    ctx.moveTo(PAGE_W / 2, 286);
    ctx.lineTo(PAGE_W / 2, 436);
    ctx.stroke();

    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#18181E';
    ctx.font = '700 22px "Tajawal", Arial, sans-serif';
    ctx.fillText('اسم الطالب الثلاثي:', PAGE_W - 154, 249);
    ctx.fillText('الشعبة / الكروب:', PAGE_W - 154, 323);
    ctx.fillText('المادة الدراسية:', PAGE_W / 2 - 24, 323);
    ctx.fillText('الرقم الامتحاني:', PAGE_W - 154, 398);
    ctx.fillText('التاريخ:', PAGE_W / 2 - 24, 398);

    // Fill pre-set metadata (subject/date) if printing a customized sheet
    ctx.font = '600 23px "Tajawal", Arial, sans-serif';
    ctx.fillStyle = '#2B3A55';
    const subjectVal = (sampleData && sampleData.subject) || (meta && meta.subject) || '';
    const sectionVal = (sampleData && sampleData.section) || '';
    const nameVal = (sampleData && sampleData.name) || '';
    const dateVal = (sampleData && sampleData.date) || (meta && meta.date) || '';
    const idVal = (sampleData && sampleData.studentId) || '';

    if (nameVal) ctx.fillText(nameVal, PAGE_W - 355, 249);
    if (sectionVal) ctx.fillText(sectionVal, PAGE_W - 320, 323);
    if (subjectVal) ctx.fillText(subjectVal, PAGE_W / 2 - 185, 323);
    if (idVal) ctx.fillText(idVal, PAGE_W - 320, 398);
    if (dateVal) ctx.fillText(dateVal, PAGE_W / 2 - 125, 398);

    // Instructions line
    ctx.fillStyle = '#3A352C';
    ctx.textAlign = 'center';
    ctx.font = '600 18px "Tajawal", Arial, sans-serif';
    ctx.fillText('التعليمات: ظلّل دائرة واحدة فقط بشكل كامل لكل سؤال · ترك السؤال أو التظليل المزدوج يُحتسب (صفر) · درجة واحدة لكل سؤال صحيح', PAGE_W / 2, 474);

    // Bubble Layout
    ctx.direction = 'ltr';
    const layout = getLayout(questionCount);

    // Column frames & headers
    layout.colBoxes.forEach((box, idx) => {
      ctx.strokeStyle = '#3E3E44';
      ctx.lineWidth = 1.8;
      ctx.strokeRect(box.x, box.y, box.w, box.h);

      // Column header bar
      ctx.fillStyle = '#18181E';
      ctx.fillRect(box.x, box.y, box.w, 60);

      // Q# label
      ctx.fillStyle = '#D4AF37';
      ctx.textAlign = 'center';
      ctx.font = '700 20px "Tajawal", Arial, sans-serif';
      const qRef = layout.questions.find((q) => q.col === idx);
      if (qRef) {
        ctx.fillText('ت', qRef.labelX, box.y + 32);
        qRef.options.forEach((opt) => {
          ctx.fillStyle = '#F5F1E6';
          ctx.font = '700 22px "Cinzel", Georgia, sans-serif';
          ctx.fillText(opt.key, opt.x, box.y + 32);
        });
      }
    });

    // Questions & Bubbles
    layout.questions.forEach((qItem, idx) => {
      // Subtle zebra row tint inside column
      if (idx % 2 === 1) {
        const box = layout.colBoxes[qItem.col];
        const rowH = questionCount === 25 ? 72 : 91;
        ctx.fillStyle = 'rgba(212, 175, 55, 0.045)';
        ctx.fillRect(box.x + 2, qItem.y - rowH / 2 + 2, box.w - 4, rowH - 4);
      }

      // Question number
      ctx.fillStyle = '#111115';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${questionCount === 25 ? 21 : 23}px Arial, sans-serif`;
      ctx.fillText(String(qItem.q), qItem.labelX, qItem.y + 1);

      // Circles
      const marks = sampleData && sampleData.marks ? sampleData.marks[qItem.q] : null;
      qItem.options.forEach((opt) => {
        ctx.beginPath();
        ctx.arc(opt.x, opt.y, opt.r, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = '#3B3B42';
        ctx.lineWidth = 2.1;
        ctx.stroke();

        // Very faint option letter inside (won't affect ring-normalized OMR threshold)
        ctx.fillStyle = '#D6D2C7';
        ctx.font = `600 ${Math.round(opt.r * 0.72)}px Arial, sans-serif`;
        ctx.fillText(opt.key, opt.x, opt.y + 1);

        // Demo shaded mark (handles string 'A' or array ['A','C'] for double-shade!)
        if (marks) {
          const list = Array.isArray(marks) ? marks : [marks];
          if (list.includes(opt.key)) {
            ctx.beginPath();
            ctx.arc(opt.x + (sampleData.jitter ? (Math.random() - 0.5) * 2 : 0),
                    opt.y + (sampleData.jitter ? (Math.random() - 0.5) * 2 : 0),
                    opt.r * 0.9, 0, Math.PI * 2);
            ctx.fillStyle = sampleData.inkColor || '#1D1D22';
            ctx.fill();
          }
        }
      });
    });

    // Bottom footer & score summary stamp box
    ctx.direction = 'rtl';
    ctx.fillStyle = '#5B5548';
    ctx.textAlign = 'center';
    ctx.font = '600 17px "Tajawal", Arial, sans-serif';
    ctx.fillText(`الدرجة الكلية: ${questionCount} درجة  |  لا تكتب أو ترسم بالقرب من المربعات السوداء في الزوايا الأربع`, PAGE_W / 2, PAGE_H - 96);

    ctx.restore();
    return canvas;
  }

  /**
   * Generates a skewed/rotated realistic sample sheet canvas for demo testing
   */
  function createDemoSheetDataUrl(questionCount, sampleData) {
    const base = document.createElement('canvas');
    drawBubbleSheet(base, questionCount, { scale: 1 }, sampleData);

    // Apply slight realistic scanner rotation so perspective correction gets exercised!
    const angleDeg = sampleData.rotateDeg || 0;
    if (!angleDeg) {
      return base.toDataURL('image/jpeg', 0.92);
    }
    const out = document.createElement('canvas');
    out.width = PAGE_W;
    out.height = PAGE_H;
    const octx = out.getContext('2d');
    octx.fillStyle = '#E6E4DE';
    octx.fillRect(0, 0, PAGE_W, PAGE_H);
    octx.translate(PAGE_W / 2, PAGE_H / 2);
    octx.rotate((angleDeg * Math.PI) / 180);
    octx.scale(0.95, 0.95);
    octx.drawImage(base, -PAGE_W / 2, -PAGE_H / 2);
    return out.toDataURL('image/jpeg', 0.92);
  }

  global.SheetTemplate = {
    PAGE_W,
    PAGE_H,
    MARKER_SIZE,
    FIDUCIALS,
    OPTIONS,
    HEADER_CROP,
    getLayout,
    buildCustomGrid,
    drawBubbleSheet,
    createDemoSheetDataUrl
  };
})(window);
