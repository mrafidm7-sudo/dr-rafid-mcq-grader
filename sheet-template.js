/**
 * Unified canonical geometry for calibrated MCQ Bubble Sheets (10, 20, 25 questions)
 * supporting BOTH option styles:
 *   - 'en': A, B, C, D  (LTR)
 *   - 'ar': أ, ب, ج, د  (RTL)
 *
 * Also encodes a compact, fault-tolerant 20-bit optical barcode strip in the top margin
 * (between the top-left and top-right fiducial markers) containing:
 *   [12-bit serial number (1..4095)] [2-bit model] [1-bit lang] [1-bit reserved] [4-bit checksum]
 * Flanked by 2 solid sentinel blocks so omr.js reads exact Student Serial #, Model & Language
 * with near-100% accuracy even if scanned papers are shuffled or tilted!
 *
 * Canonical warped image space: 1240 x 1754 px (A4 aspect ratio 1 : 1.4145).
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

  // Canonical internal keys (always A/B/C/D for clean uniform scoring)
  const OPTIONS = ['A', 'B', 'C', 'D'];
  const OPTION_LABELS = {
    en: { A: 'A', B: 'B', C: 'C', D: 'D' },
    ar: { A: 'أ', B: 'ب', C: 'ج', D: 'د' }
  };

  // Optical Barcode Strip geometry (centered at top between fiducials, well above title/handwriting)
  // 22 slots total: [sentinel=1] [20 data+checksum bits] [sentinel=1]
  const BARCODE = {
    totalSlots: 22,
    bitCount: 20,
    xStart: 278,
    yCenter: 62,
    cellW: 26,
    cellH: 20,
    stepX: 31.2
  };

  // Student info header crop region in canonical space
  const HEADER_CROP = { x: 110, y: 205, w: 1020, h: 255 };

  function getOptionLabel(key, lang) {
    const map = OPTION_LABELS[lang === 'ar' ? 'ar' : 'en'];
    return map[key] || key;
  }

  function getOptionLabelsArray(lang) {
    const l = lang === 'ar' ? 'ar' : 'en';
    return OPTIONS.map((k) => ({ key: k, label: OPTION_LABELS[l][k] }));
  }

  function modelToCode(questionCount) {
    const n = Number(questionCount);
    if (n === 10) return 1;
    if (n === 20) return 2;
    if (n === 25) return 3;
    return 0;
  }

  function codeToModel(code) {
    if (code === 1) return 10;
    if (code === 2) return 20;
    if (code === 3) return 25;
    return null;
  }

  /**
   * Computes a simple 4-bit checksum over the 16 payload bits using nibble XOR + mix.
   */
  function computeBarcodeChecksum(payload16) {
    const n0 = (payload16 >> 12) & 0xF;
    const n1 = (payload16 >> 8) & 0xF;
    const n2 = (payload16 >> 4) & 0xF;
    const n3 = payload16 & 0xF;
    return (n0 ^ n1 ^ n2 ^ n3 ^ 0xA) & 0xF;
  }

  /**
   * Encodes { serial, model, lang } into an array of 20 bits (MSB first).
   */
  function encodeBarcodeBits(serial, model, lang) {
    const s = Math.max(0, Math.min(4095, Number(serial) || 0));
    const m = modelToCode(model) & 0x3;
    const l = lang === 'ar' ? 1 : 0;
    // payload16: [12-bit serial][2-bit model][1-bit lang][1-bit flag=1 for printed barcode]
    const payload16 = ((s & 0xFFF) << 4) | (m << 2) | (l << 1) | 1;
    const csum = computeBarcodeChecksum(payload16);
    const full20 = (payload16 << 4) | csum;
    const bits = [];
    for (let i = 19; i >= 0; i--) {
      bits.push((full20 >> i) & 1);
    }
    return bits;
  }

  /**
   * Decodes 20 bits back into { serial, model, lang } with checksum validation.
   */
  function decodeBarcodeBits(bits) {
    if (!bits || bits.length !== 20) return null;
    let full20 = 0;
    for (let i = 0; i < 20; i++) {
      full20 = (full20 << 1) | (bits[i] ? 1 : 0);
    }
    const payload16 = (full20 >> 4) & 0xFFFF;
    const csum = full20 & 0xF;
    if ((payload16 & 1) !== 1) return null;
    if (computeBarcodeChecksum(payload16) !== csum) return null;

    const serial = (payload16 >> 4) & 0xFFF;
    const modelCode = (payload16 >> 2) & 0x3;
    const langBit = (payload16 >> 1) & 1;
    const model = codeToModel(modelCode);
    if (!model) return null;

    return {
      serial,
      model,
      lang: langBit === 1 ? 'ar' : 'en'
    };
  }

  /**
   * Returns exact canonical bubble center coordinates for a given exam model (10, 20, or 25)
   * and option language ('en' LTR A→D | 'ar' RTL أ→د with question # on the right).
   */
  function getLayout(questionCount, lang = 'en') {
    const count = Number(questionCount);
    const isAr = lang === 'ar';
    const questions = [];

    function buildColumnQuestions(indices, colIdx, box, rowStartY, rowGap, bubbleR, optionGap) {
      let labelX;
      let firstBubbleX;
      if (isAr) {
        // RTL: question number on right edge, then أ ب ج د going RIGHT -> LEFT
        labelX = box.x + box.w - 62;
        firstBubbleX = box.x + box.w - 150;
      } else {
        // LTR: question number on left edge, then A B C D going LEFT -> RIGHT
        labelX = box.x + 56;
        firstBubbleX = box.x + 142;
      }
      // Slightly wider margins on single-column 10-question sheet
      if (count === 10) {
        if (isAr) {
          labelX = box.x + box.w - 102;
          firstBubbleX = box.x + box.w - 216;
        } else {
          labelX = box.x + 105;
          firstBubbleX = box.x + 220;
        }
      }

      indices.forEach((qNum, row) => {
        const y = rowStartY + row * rowGap;
        const options = OPTIONS.map((key, idx) => ({
          key,
          label: getOptionLabel(key, lang),
          x: isAr ? firstBubbleX - idx * optionGap : firstBubbleX + idx * optionGap,
          y,
          r: bubbleR
        }));
        questions.push({
          q: qNum,
          col: colIdx,
          labelX,
          y,
          options
        });
      });
    }

    if (count === 10) {
      const box = { x: 300, y: 525, w: 640, h: 1045 };
      buildColumnQuestions(
        Array.from({ length: 10 }, (_, i) => i + 1),
        0, box, 635, 92, 23, 112
      );
      return { count: 10, lang: isAr ? 'ar' : 'en', columns: 1, bubbleR: 23, headerY: 560, colBoxes: [box], questions };
    }

    if (count === 20) {
      const boxes = [
        { x: 112, y: 525, w: 486, h: 1040 },
        { x: 642, y: 525, w: 486, h: 1040 }
      ];
      // On Arabic sheets, Q1-Q10 sit in the RIGHT column so reading flows naturally right-to-left!
      const col0Nums = Array.from({ length: 10 }, (_, i) => i + 1);
      const col1Nums = Array.from({ length: 10 }, (_, i) => i + 11);
      if (isAr) {
        buildColumnQuestions(col0Nums, 1, boxes[1], 640, 91, 20, 86);
        buildColumnQuestions(col1Nums, 0, boxes[0], 640, 91, 20, 86);
      } else {
        buildColumnQuestions(col0Nums, 0, boxes[0], 640, 91, 20, 86);
        buildColumnQuestions(col1Nums, 1, boxes[1], 640, 91, 20, 86);
      }
      questions.sort((a, b) => a.q - b.q);
      return { count: 20, lang: isAr ? 'ar' : 'en', columns: 2, bubbleR: 20, headerY: 565, colBoxes: boxes, questions };
    }

    // Default: 25 questions (13 in first column, 12 in second column)
    const boxes = [
      { x: 112, y: 515, w: 486, h: 1055 },
      { x: 642, y: 515, w: 486, h: 1055 }
    ];
    const col0Nums = Array.from({ length: 13 }, (_, i) => i + 1);
    const col1Nums = Array.from({ length: 12 }, (_, i) => i + 14);
    if (isAr) {
      buildColumnQuestions(col0Nums, 1, boxes[1], 612, 72, 19, 86);
      buildColumnQuestions(col1Nums, 0, boxes[0], 612, 72, 19, 86);
    } else {
      buildColumnQuestions(col0Nums, 0, boxes[0], 612, 72, 19, 86);
      buildColumnQuestions(col1Nums, 1, boxes[1], 612, 72, 19, 86);
    }
    questions.sort((a, b) => a.q - b.q);
    return { count: 25, lang: isAr ? 'ar' : 'en', columns: 2, bubbleR: 19, headerY: 552, colBoxes: boxes, questions };
  }

  /**
   * Computes custom bubble layout from a user-dragged 4-corner grid box.
   */
  function buildCustomGrid(questionCount, corners, opts) {
    const count = Number(questionCount);
    const cols = opts.columns || (count <= 10 ? 1 : 2);
    const rtlOptions = Boolean(opts.rtlOptions);
    const lang = opts.lang || (rtlOptions ? 'ar' : 'en');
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

    const cellW = (colSpanW * singleColW) / 4;
    const cellH = colSpanH / Math.max(rowsPerCol, 1);
    const estimatedR = Math.max(8, Math.min(cellW, cellH) * 0.31);

    const questions = [];
    for (let i = 0; i < count; i++) {
      const colLogical = Math.floor(i / rowsPerCol);
      const colPhysical = rtlOptions && cols > 1 ? cols - 1 - colLogical : colLogical;
      const row = i % rowsPerCol;
      const uStart = colPhysical * (singleColW + colGapRatio);
      const v = rowsPerCol === 1 ? 0.5 : (row + 0.5) / rowsPerCol;

      const options = keys.map((key, kIdx) => {
        const u = uStart + ((kIdx + 0.5) / 4) * singleColW;
        const pt = bilerp(u, v);
        return { key, label: getOptionLabel(key, lang), x: pt.x, y: pt.y, r: estimatedR };
      });
      options.sort((a, b) => OPTIONS.indexOf(a.key) - OPTIONS.indexOf(b.key));
      questions.push({ q: i + 1, col: colPhysical, options });
    }
    return { count, lang, columns: cols, bubbleR: estimatedR, questions, custom: true, corners };
  }

  /**
   * Renders a crisp, print-ready calibrated bubble sheet onto a canvas.
   * Supports BOTH 'en' (A,B,C,D) and 'ar' (أ,ب,ج,د) models, optional pre-printed
   * Student Name + Serial # + Optical Barcode Strip, and optional demo marks.
   */
  function drawBubbleSheet(canvas, questionCount, meta, sampleData) {
    const scale = meta && meta.scale ? meta.scale : 1;
    const lang = (sampleData && sampleData.lang) || (meta && meta.lang) || 'en';
    const isAr = lang === 'ar';
    const serialNum = (sampleData && sampleData.serial) || (meta && meta.serial) || 0;

    canvas.width = Math.round(PAGE_W * scale);
    canvas.height = Math.round(PAGE_H * scale);
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.scale(scale, scale);

    // Pure white paper background
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);

    if (sampleData && sampleData.paperTint) {
      ctx.fillStyle = sampleData.paperTint;
      ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    }

    // 4 Corner Solid Black Fiducial Alignment Squares
    ctx.fillStyle = '#000000';
    Object.values(FIDUCIALS).forEach((pt) => {
      ctx.fillRect(pt.x - MARKER_SIZE / 2, pt.y - MARKER_SIZE / 2, MARKER_SIZE, MARKER_SIZE);
    });

    // Optical ID Barcode Strip (ALWAYS printed when serial > 0 OR Arabic/model code helps auto-detection!)
    if (serialNum > 0 || isAr) {
      const bits = encodeBarcodeBits(serialNum, questionCount, lang);
      const slots = [1, ...bits, 1]; // left sentinel + 20 bits + right sentinel
      // Clean white backing pad so scanner contrast is razor sharp
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(BARCODE.xStart - 16, BARCODE.yCenter - BARCODE.cellH / 2 - 8,
        BARCODE.totalSlots * BARCODE.stepX + 26, BARCODE.cellH + 16);

      slots.forEach((bit, idx) => {
        const bx = BARCODE.xStart + idx * BARCODE.stepX;
        const by = BARCODE.yCenter - BARCODE.cellH / 2;
        if (bit === 1) {
          ctx.fillStyle = '#000000';
          ctx.fillRect(bx, by, BARCODE.cellW, BARCODE.cellH);
        } else {
          // Very faint hairline frame (stays virtually white to OMR threshold)
          ctx.strokeStyle = '#E4DFD3';
          ctx.lineWidth = 1;
          ctx.strokeRect(bx, by, BARCODE.cellW, BARCODE.cellH);
        }
      });
    }

    // Outer subtle hairline guide
    ctx.strokeStyle = '#D5CEC0';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(108, 128, PAGE_W - 216, PAGE_H - 256);

    // Top Academic Title
    ctx.fillStyle = '#111115';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 32px "Cinzel", Georgia, serif';
    ctx.fillText('Dr. MOHAMMED RAFID', PAGE_W / 2, 118);

    ctx.direction = 'rtl';
    ctx.font = '600 20px "Tajawal", "IBM Plex Sans Arabic", Arial, sans-serif';
    ctx.fillStyle = '#7A5E12';
    const choiceDesc = isAr ? 'اختيارات (أ، ب، ج، د)' : 'اختيارات (A, B, C, D)';
    const subtitle = `نموذج إجابة الامتحان — ${questionCount} ${questionCount === 10 ? 'أسئلة' : 'سؤالاً'} · ${choiceDesc}`;
    ctx.fillText(subtitle, PAGE_W / 2, 165);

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

    // Horizontal & vertical dividers inside info box
    ctx.strokeStyle = '#C9C2B2';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(130, 286);
    ctx.lineTo(PAGE_W - 130, 286);
    ctx.moveTo(130, 360);
    ctx.lineTo(PAGE_W - 130, 360);
    ctx.moveTo(PAGE_W / 2, 286);
    ctx.lineTo(PAGE_W / 2, 436);
    ctx.stroke();

    // Prominent Serial # badge on top-left corner of info box when personalized
    const displaySerial = serialNum > 0 ? String(serialNum) : '';
    if (displaySerial) {
      ctx.fillStyle = '#141418';
      ctx.fillRect(132, 214, 152, 71);
      ctx.strokeStyle = '#D4AF37';
      ctx.lineWidth = 2;
      ctx.strokeRect(132, 214, 152, 71);
      ctx.direction = 'rtl';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#D4AF37';
      ctx.font = '700 14px "Tajawal", Arial, sans-serif';
      ctx.fillText('التسلسل في القائمة', 208, 232);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 30px Arial, sans-serif';
      ctx.fillText(displaySerial, 208, 262);
    }

    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#18181E';
    ctx.font = '700 22px "Tajawal", Arial, sans-serif';
    ctx.fillText('اسم الطالب الثلاثي:', PAGE_W - 154, 249);
    ctx.fillText('الشعبة / الكروب:', PAGE_W - 154, 323);
    ctx.fillText('المادة الدراسية:', PAGE_W / 2 - 24, 323);
    ctx.fillText('التسلسل / الرقم:', PAGE_W - 154, 398);
    ctx.fillText('التاريخ:', PAGE_W / 2 - 24, 398);

    // Pre-printed Student Info Values
    const nameVal = (sampleData && sampleData.name) || (meta && meta.studentName) || '';
    const sectionVal = (sampleData && sampleData.section) || (meta && meta.section) || '';
    const subjectVal = (sampleData && sampleData.subject) || (meta && meta.subject) || '';
    const dateVal = (sampleData && sampleData.date) || (meta && meta.date) || '';
    const idVal = (sampleData && sampleData.studentId) || displaySerial || '';

    ctx.fillStyle = '#121826';
    ctx.font = '700 25px "Tajawal", Arial, sans-serif';
    if (nameVal) ctx.fillText(nameVal, PAGE_W - 355, 249);
    ctx.font = '600 22px "Tajawal", Arial, sans-serif';
    ctx.fillStyle = '#23314A';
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
    const layout = getLayout(questionCount, lang);

    // Column frames & headers
    layout.colBoxes.forEach((box, idx) => {
      ctx.strokeStyle = '#3E3E44';
      ctx.lineWidth = 1.8;
      ctx.strokeRect(box.x, box.y, box.w, box.h);

      ctx.fillStyle = '#18181E';
      ctx.fillRect(box.x, box.y, box.w, 60);

      const qRef = layout.questions.find((q) => q.col === idx);
      if (qRef) {
        ctx.fillStyle = '#D4AF37';
        ctx.textAlign = 'center';
        ctx.font = '700 20px "Tajawal", Arial, sans-serif';
        ctx.fillText('ت', qRef.labelX, box.y + 32);

        qRef.options.forEach((opt) => {
          ctx.fillStyle = '#F5F1E6';
          ctx.font = isAr
            ? '700 24px "Tajawal", "IBM Plex Sans Arabic", Arial, sans-serif'
            : '700 22px "Cinzel", Georgia, serif';
          ctx.fillText(opt.label, opt.x, box.y + 32);
        });
      }
    });

    // Questions & Bubbles
    layout.questions.forEach((qItem, idx) => {
      const box = layout.colBoxes[qItem.col];
      const rowH = questionCount === 25 ? 72 : 91;
      if (idx % 2 === 1) {
        ctx.fillStyle = 'rgba(212, 175, 55, 0.045)';
        ctx.fillRect(box.x + 2, qItem.y - rowH / 2 + 2, box.w - 4, rowH - 4);
      }

      ctx.fillStyle = '#111115';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${questionCount === 25 ? 21 : 23}px Arial, sans-serif`;
      ctx.fillText(String(qItem.q), qItem.labelX, qItem.y + 1);

      const marks = sampleData && sampleData.marks ? sampleData.marks[qItem.q] : null;
      qItem.options.forEach((opt) => {
        ctx.beginPath();
        ctx.arc(opt.x, opt.y, opt.r, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = '#3B3B42';
        ctx.lineWidth = 2.1;
        ctx.stroke();

        // Very faint option label inside bubble
        ctx.fillStyle = '#D6D2C7';
        ctx.font = isAr
          ? `700 ${Math.round(opt.r * 0.85)}px "Tajawal", Arial, sans-serif`
          : `600 ${Math.round(opt.r * 0.72)}px Arial, sans-serif`;
        ctx.fillText(opt.label, opt.x, opt.y + 1);

        if (marks) {
          const list = Array.isArray(marks) ? marks : [marks];
          if (list.includes(opt.key)) {
            ctx.beginPath();
            ctx.arc(
              opt.x + (sampleData.jitter ? (Math.random() - 0.5) * 2 : 0),
              opt.y + (sampleData.jitter ? (Math.random() - 0.5) * 2 : 0),
              opt.r * 0.9, 0, Math.PI * 2
            );
            ctx.fillStyle = sampleData.inkColor || '#1D1D22';
            ctx.fill();
          }
        }
      });
    });

    // Bottom footer
    ctx.direction = 'rtl';
    ctx.fillStyle = '#5B5548';
    ctx.textAlign = 'center';
    ctx.font = '600 17px "Tajawal", Arial, sans-serif';
    ctx.fillText(`الدرجة الكلية: ${questionCount} درجة  |  لا تكتب أو ترسم بالقرب من المربعات السوداء في الزوايا أو الشريط العلوي`, PAGE_W / 2, PAGE_H - 96);

    ctx.restore();
    return canvas;
  }

  /**
   * Generates a realistic skewed sample sheet data URL for instant demo testing.
   */
  function createDemoSheetDataUrl(questionCount, sampleData) {
    const base = document.createElement('canvas');
    drawBubbleSheet(base, questionCount, { scale: 1, lang: sampleData.lang || 'en', serial: sampleData.serial || 0 }, sampleData);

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
    OPTION_LABELS,
    BARCODE,
    HEADER_CROP,
    getOptionLabel,
    getOptionLabelsArray,
    encodeBarcodeBits,
    decodeBarcodeBits,
    getLayout,
    buildCustomGrid,
    drawBubbleSheet,
    createDemoSheetDataUrl
  };
})(window);
