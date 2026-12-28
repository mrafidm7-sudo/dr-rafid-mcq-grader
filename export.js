/**
 * Export Engine for Dr. MOHAMMED RAFID MCQ Grader.
 *   1. Printable Calibrated Bubble Sheet PDF (A,B,C,D and أ,ب,ج,د — 10, 20, 25 questions)
 *   2. Personalized Multi-Page Bubble Sheets PDF (pre-printed Student Name + Serial # + Barcode per page!)
 *   3. Detailed Arabic RTL Grading Report PDF (real Serial #, Student Name, Arabic/EN option labels)
 *   4. Native OOXML Word (.docx) Report (real Serial #, Student Name, Arabic/EN option labels)
 */
(function (global) {
  'use strict';

  function escHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escXml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function optLabel(key, lang) {
    if (!key || key === '-') return '-';
    return global.SheetTemplate ? global.SheetTemplate.getOptionLabel(key, lang) : key;
  }

  function getGradeLabel(pct) {
    if (pct >= 90) return 'امتياز';
    if (pct >= 80) return 'جيد جداً';
    if (pct >= 70) return 'جيد';
    if (pct >= 60) return 'متوسط';
    if (pct >= 50) return 'مقبول';
    return 'راسب';
  }

  async function saveBlob(blob, filename) {
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    if (isIOS && navigator.canShare) {
      try {
        const file = new File([blob], filename, { type: blob.type });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: filename });
          return 'shared';
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return 'cancelled';
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1500);
    return 'downloaded';
  }

  /**
   * Generates a blank print-ready A4 Calibrated Bubble Sheet PDF (10, 20, or 25 questions, EN or AR).
   */
  async function downloadBubbleSheetPDF(questionCount, meta) {
    const { jsPDF } = global.jspdf;
    const lang = meta && meta.lang === 'ar' ? 'ar' : 'en';
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }

    const canvas = document.createElement('canvas');
    global.SheetTemplate.drawBubbleSheet(canvas, questionCount, {
      scale: 2,
      lang,
      subject: meta && meta.subject ? meta.subject : '',
      section: meta && meta.section ? meta.section : '',
      date: meta && meta.date ? meta.date : ''
    });

    const imgData = canvas.toDataURL('image/png');
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    doc.addImage(imgData, 'PNG', 0, 0, 210, 297, undefined, 'FAST');
    const blob = doc.output('blob');
    const langTag = lang === 'ar' ? 'AR' : 'EN';
    const filename = `BubbleSheet_${questionCount}_${langTag}_Dr_Mohammed_Rafid.pdf`;
    return saveBlob(blob, filename);
  }

  /**
   * Generates a SINGLE multi-page A4 PDF containing one personalized calibrated sheet per student.
   * Each page prints the Student's Name, Serial #, Section, Subject, Date, AND unique binary barcode!
   */
  async function downloadPersonalizedSheetsPDF(params) {
    const { questionCount, lang = 'en', students, meta = {}, onProgress } = params;
    if (!students || !students.length) {
      throw new Error('لا يوجد طلاب في القائمة');
    }
    const { jsPDF } = global.jspdf;
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }

    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    const canvas = document.createElement('canvas');

    for (let i = 0; i < students.length; i++) {
      const st = students[i];
      if (typeof onProgress === 'function') {
        onProgress(i + 1, students.length, st.name);
        // Yield briefly so UI spinner/progress text paints smoothly on iPhone
        await new Promise((r) => setTimeout(r, 0));
      }

      global.SheetTemplate.drawBubbleSheet(canvas, questionCount, {
        scale: 1.65, // ~2046 x 2894 px — crisp print quality while staying fast on iPhone memory!
        lang,
        serial: st.serial,
        studentName: st.name,
        section: st.section || meta.section || '',
        subject: meta.subject || '',
        date: meta.date || ''
      });

      const imgData = canvas.toDataURL('image/jpeg', 0.9);
      if (i > 0) doc.addPage();
      doc.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
    }

    const langTag = lang === 'ar' ? 'AR' : 'EN';
    const safeSubj = (meta.subject || 'MCQ').replace(/[^\w\u0600-\u06FF-]+/g, '_');
    const safeSec = (meta.section || '').replace(/[^\w\u0600-\u06FF-]+/g, '_');
    const filename = `Sheets_${safeSubj}${safeSec ? '_' + safeSec : ''}_${questionCount}Q_${langTag}_${students.length}Students.pdf`;
    return saveBlob(doc.output('blob'), filename);
  }

  function computeStats(rows, maxScore) {
    if (!rows.length) {
      return { count: 0, avg: 0, max: 0, min: 0, passCount: 0, passRate: 0 };
    }
    const scores = rows.map((r) => r.grade.score);
    const sum = scores.reduce((a, b) => a + b, 0);
    const passCount = rows.filter((r) => r.grade.percentage >= 50).length;
    return {
      count: rows.length,
      avg: Math.round((sum / rows.length) * 100) / 100,
      max: Math.max(...scores),
      min: Math.min(...scores),
      passCount,
      passRate: Math.round((passCount / rows.length) * 1000) / 10,
      maxScore
    };
  }

  function createReportPageElement(options) {
    const {
      meta,
      questionCount,
      lang = 'en',
      stats,
      rowsSlice,
      startIndex,
      pageNum,
      totalPages,
      isFirstPage,
      includeBreakdown,
      answerKey,
      isBreakdownPage
    } = options;

    const choiceDesc = lang === 'ar' ? 'أ، ب، ج، د' : 'A, B, C, D';
    const el = document.createElement('div');
    el.dir = 'rtl';
    el.style.cssText = [
      'width:794px',
      'min-height:1122px',
      'background:#FFFFFF',
      'color:#141418',
      'font-family:"Tajawal","IBM Plex Sans Arabic",Arial,sans-serif',
      'padding:36px 38px 46px',
      'box-sizing:border-box',
      'position:relative',
      'line-height:1.45'
    ].join(';');

    const headerHtml = `
      <div style="background:#0E0E12;border-bottom:4px solid #D4AF37;border-radius:10px;padding:18px 24px;display:flex;justify-content:space-between;align-items:center;margin-bottom:18px;">
        <div style="text-align:right;">
          <div style="font-size:19px;font-weight:700;color:#F5F1E6;">تقرير نتائج تصحيح الامتحان (MCQ)</div>
          <div style="font-size:12px;color:#D4AF37;margin-top:3px;">نموذج ${questionCount} ${questionCount === 10 ? 'أسئلة' : 'سؤالاً'} · اختيارات (${choiceDesc}) · درجة واحدة لكل سؤال صحيح</div>
        </div>
        <div style="text-align:left;direction:ltr;">
          <div style="font-family:'Cinzel',Georgia,serif;font-size:20px;font-weight:700;color:#D4AF37;letter-spacing:1.2px;">Dr. MOHAMMED RAFID</div>
          <div style="font-size:11px;color:#C8C2B4;margin-top:2px;">نظام التصحيح الإلكتروني الدقيق</div>
        </div>
      </div>
    `;

    let bodyHtml = '';

    if (isFirstPage && !isBreakdownPage) {
      bodyHtml += `
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:14px;background:#F8F6F0;border:1px solid #DFD7C1;border-radius:8px;padding:12px 16px;font-size:13px;">
          <div><span style="color:#6E6758;font-weight:600;">المادة الدراسية:</span> <strong>${escHtml(meta.subject || 'غير محددة')}</strong></div>
          <div><span style="color:#6E6758;font-weight:600;">الشعبة الافتراضية:</span> <strong>${escHtml(meta.section || 'متعددة / الكل')}</strong></div>
          <div><span style="color:#6E6758;font-weight:600;">تاريخ الامتحان:</span> <strong>${escHtml(meta.date || new Date().toLocaleDateString('ar-IQ'))}</strong></div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-bottom:18px;">
          <div style="background:#141418;color:#F5F1E6;border-radius:8px;padding:10px 8px;text-align:center;">
            <div style="font-size:11px;color:#D4AF37;">عدد الأوراق</div>
            <div style="font-size:20px;font-weight:700;margin-top:2px;">${stats.count}</div>
          </div>
          <div style="background:#F8F6F0;border:1px solid #D4AF37;border-radius:8px;padding:10px 8px;text-align:center;">
            <div style="font-size:11px;color:#6E6758;">متوسط الدرجات</div>
            <div style="font-size:20px;font-weight:700;color:#141418;margin-top:2px;">${stats.avg}<span style="font-size:12px;color:#7A5E12;">/${questionCount}</span></div>
          </div>
          <div style="background:#ECFDF5;border:1px solid #A7F3D0;border-radius:8px;padding:10px 8px;text-align:center;">
            <div style="font-size:11px;color:#065F46;">أعلى درجة</div>
            <div style="font-size:20px;font-weight:700;color:#047857;margin-top:2px;">${stats.max}</div>
          </div>
          <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;padding:10px 8px;text-align:center;">
            <div style="font-size:11px;color:#991B1B;">أدنى درجة</div>
            <div style="font-size:20px;font-weight:700;color:#B91C1C;margin-top:2px;">${stats.min}</div>
          </div>
          <div style="background:#FFFBEB;border:1px solid #FDE68A;border-radius:8px;padding:10px 8px;text-align:center;">
            <div style="font-size:11px;color:#92400E;">نسبة النجاح</div>
            <div style="font-size:20px;font-weight:700;color:#B45309;margin-top:2px;">${stats.passRate}%</div>
          </div>
        </div>
      `;
    }

    if (!isBreakdownPage) {
      const tableRows = rowsSlice.map((r, i) => {
        const displaySerial = r.serial ? r.serial : (startIndex + i + 1);
        const g = r.grade;
        const bg = i % 2 === 1 ? '#FAF8F2' : '#FFFFFF';
        const passed = g.percentage >= 50;
        return `
          <tr style="background:${bg};">
            <td style="padding:8px 6px;border:1px solid #DDD6C4;text-align:center;font-weight:700;">${escHtml(displaySerial)}</td>
            <td style="padding:8px 10px;border:1px solid #DDD6C4;text-align:right;font-weight:600;">${escHtml(r.studentName || `طالب ${displaySerial}`)}</td>
            <td style="padding:8px 6px;border:1px solid #DDD6C4;text-align:center;">${escHtml(r.section || meta.section || '—')}</td>
            <td style="padding:8px 6px;border:1px solid #DDD6C4;text-align:center;">${escHtml(r.subject || meta.subject || '—')}</td>
            <td style="padding:8px 5px;border:1px solid #DDD6C4;text-align:center;color:#047857;font-weight:700;">${g.correctCount}</td>
            <td style="padding:8px 5px;border:1px solid #DDD6C4;text-align:center;color:#B91C1C;">${g.wrongCount}</td>
            <td style="padding:8px 5px;border:1px solid #DDD6C4;text-align:center;color:#475569;">${g.blankCount}</td>
            <td style="padding:8px 5px;border:1px solid #DDD6C4;text-align:center;color:#B45309;">${g.doubleCount}</td>
            <td style="padding:8px 6px;border:1px solid #DDD6C4;text-align:center;font-weight:700;background:#F5EFE0;color:#111115;">${g.score} / ${questionCount}</td>
            <td style="padding:8px 6px;border:1px solid #DDD6C4;text-align:center;font-weight:600;color:${passed ? '#047857' : '#B91C1C'};">${getGradeLabel(g.percentage)}</td>
          </tr>
        `;
      }).join('');

      bodyHtml += `
        <div style="font-size:13px;font-weight:700;color:#141418;margin-bottom:8px;">جدول درجات الطلاب التفصيلي (حسب التسلسل في القائمة)</div>
        <table style="width:100%;border-collapse:collapse;font-size:11.5px;">
          <thead>
            <tr style="background:#141418;color:#D4AF37;">
              <th style="padding:9px 5px;border:1px solid #2A2A32;width:40px;">ت</th>
              <th style="padding:9px 8px;border:1px solid #2A2A32;text-align:right;">اسم الطالب</th>
              <th style="padding:9px 5px;border:1px solid #2A2A32;width:66px;">الشعبة</th>
              <th style="padding:9px 5px;border:1px solid #2A2A32;width:94px;">المادة</th>
              <th style="padding:9px 4px;border:1px solid #2A2A32;width:48px;">صحيح</th>
              <th style="padding:9px 4px;border:1px solid #2A2A32;width:44px;">خطأ</th>
              <th style="padding:9px 4px;border:1px solid #2A2A32;width:48px;">متروك</th>
              <th style="padding:9px 4px;border:1px solid #2A2A32;width:48px;">مزدوج</th>
              <th style="padding:9px 5px;border:1px solid #2A2A32;width:72px;">الدرجة</th>
              <th style="padding:9px 5px;border:1px solid #2A2A32;width:66px;">التقدير</th>
            </tr>
          </thead>
          <tbody>${tableRows}</tbody>
        </table>
      `;

      if (pageNum === totalPages || !includeBreakdown) {
        bodyHtml += `
          <div style="margin-top:16px;padding:10px 14px;background:#FAF8F2;border-right:4px solid #D4AF37;font-size:11px;color:#4F493C;">
            <strong>قواعد التصحيح المعتمدة:</strong>
            (1) ترك السؤال دون تظليل = صفر &nbsp;|&nbsp;
            (2) التظليل المزدوج أو الإجابة الخاطئة = صفر &nbsp;|&nbsp;
            (3) الإجابة الصحيحة الواحدة = درجة واحدة فقط (الدرجة الكلية: ${questionCount}).
          </div>
        `;
      }
    } else {
      const qNums = Array.from({ length: questionCount }, (_, i) => i + 1);
      const keyHeaders = qNums.map((q) => `<th style="padding:4px 2px;border:1px solid #2A2A32;font-size:9px;text-align:center;">${q}<div style="color:#FFF;font-size:9px;">${escHtml(optLabel(answerKey[q], lang))}</div></th>`).join('');
      const bRows = rowsSlice.map((r, i) => {
        const displaySerial = r.serial ? r.serial : (startIndex + i + 1);
        const cells = r.grade.details.map((d) => {
          let txt = '-';
          let color = '#64748B';
          let bg = '#FFFFFF';
          if (d.status === 'correct') { txt = optLabel(d.detected[0], lang); color = '#047857'; bg = '#ECFDF5'; }
          else if (d.status === 'wrong') { txt = optLabel(d.detected[0], lang); color = '#B91C1C'; bg = '#FEF2F2'; }
          else if (d.status === 'double') { txt = 'مزد'; color = '#B45309'; bg = '#FFFBEB'; }
          return `<td style="padding:4px 1px;border:1px solid #DDD6C4;text-align:center;font-size:9px;font-weight:700;color:${color};background:${bg};">${escHtml(txt)}</td>`;
        }).join('');
        return `
          <tr>
            <td style="padding:5px 6px;border:1px solid #DDD6C4;font-size:10px;font-weight:600;white-space:nowrap;max-width:136px;overflow:hidden;text-overflow:ellipsis;">${escHtml(displaySerial)}. ${escHtml(r.studentName || `طالب ${displaySerial}`)}</td>
            ${cells}
            <td style="padding:5px 4px;border:1px solid #DDD6C4;text-align:center;font-size:10px;font-weight:700;background:#F5EFE0;">${r.grade.score}</td>
          </tr>
        `;
      }).join('');

      bodyHtml += `
        <div style="font-size:13px;font-weight:700;color:#141418;margin-bottom:8px;">تفصيل إجابات الطلاب مقارنة بمفتاح الحل (مزد = تظليل مزدوج · - = متروك)</div>
        <table style="width:100%;border-collapse:collapse;direction:rtl;">
          <thead>
            <tr style="background:#141418;color:#D4AF37;">
              <th style="padding:5px 6px;border:1px solid #2A2A32;font-size:10px;text-align:right;">ت · الطالب / المفتاح</th>
              ${keyHeaders}
              <th style="padding:5px 4px;border:1px solid #2A2A32;font-size:10px;">الدرجة</th>
            </tr>
          </thead>
          <tbody>${bRows}</tbody>
        </table>
      `;
    }

    const footerHtml = `
      <div style="position:absolute;bottom:22px;left:38px;right:38px;display:flex;justify-content:space-between;align-items:center;border-top:1px solid #DFD7C1;padding-top:8px;font-size:10.5px;color:#6E6758;">
        <div>Dr. MOHAMMED RAFID — نظام تصحيح أوراق الامتحان (MCQ)</div>
        <div>صفحة ${pageNum} من ${totalPages}</div>
      </div>
    `;

    el.innerHTML = headerHtml + bodyHtml + footerHtml;
    return el;
  }

  async function downloadReportPDF(params) {
    const { rows, meta, questionCount, lang = 'en', answerKey, includeBreakdown = true } = params;
    const { jsPDF } = global.jspdf;
    const stats = computeStats(rows, questionCount);

    const pages = [];
    const firstPageSize = 16;
    const nextPageSize = 22;

    if (rows.length === 0) {
      pages.push({ slice: [], start: 0, isBreakdown: false });
    } else {
      pages.push({ slice: rows.slice(0, firstPageSize), start: 0, isBreakdown: false });
      for (let i = firstPageSize; i < rows.length; i += nextPageSize) {
        pages.push({ slice: rows.slice(i, i + nextPageSize), start: i, isBreakdown: false });
      }
      if (includeBreakdown) {
        const bSize = 26;
        for (let i = 0; i < rows.length; i += bSize) {
          pages.push({ slice: rows.slice(i, i + bSize), start: i, isBreakdown: true });
        }
      }
    }

    const sandbox = document.createElement('div');
    sandbox.style.cssText = 'position:fixed;left:-10000px;top:0;z-index:-1;background:#FFFFFF;';
    document.body.appendChild(sandbox);

    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });

    try {
      if (document.fonts && document.fonts.ready) {
        await document.fonts.ready;
      }

      for (let p = 0; p < pages.length; p++) {
        const info = pages[p];
        const pageEl = createReportPageElement({
          meta,
          questionCount,
          lang,
          stats,
          rowsSlice: info.slice,
          startIndex: info.start,
          pageNum: p + 1,
          totalPages: pages.length,
          isFirstPage: p === 0,
          includeBreakdown,
          answerKey,
          isBreakdownPage: info.isBreakdown
        });
        pageEl.setAttribute('data-pdf-page', '1');
        sandbox.innerHTML = '';
        sandbox.appendChild(pageEl);

        const canvas = await global.html2canvas(pageEl, {
          scale: 2,
          useCORS: true,
          backgroundColor: '#FFFFFF',
          logging: false,
          onclone: (clonedDoc) => {
            clonedDoc.querySelectorAll('link[rel="stylesheet"], link[rel="manifest"], link[rel="icon"], link[rel="apple-touch-icon"], img').forEach((n) => {
              if (!n.closest || !n.closest('[data-pdf-page="1"]')) n.remove();
            });
          }
        });
        const imgData = canvas.toDataURL('image/jpeg', 0.92);
        if (p > 0) doc.addPage();
        doc.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
      }
    } finally {
      document.body.removeChild(sandbox);
    }

    const safeSubj = (meta.subject || 'MCQ').replace(/[^\w\u0600-\u06FF-]+/g, '_');
    const filename = `Report_${safeSubj}_${questionCount}Q_Dr_Mohammed_Rafid.pdf`;
    return saveBlob(doc.output('blob'), filename);
  }

  function wParagraph(text, opts = {}) {
    const align = opts.align || 'right';
    const size = Math.round((opts.size || 11) * 2);
    const color = opts.color || '141418';
    const bold = opts.bold ? '<w:b/><w:bCs/>' : '';
    const font = opts.font || 'Tahoma';
    const rtl = opts.ltr ? '' : '<w:bidi/>';
    const runRtl = opts.ltr ? '' : '<w:rtl/>';
    const spaceAfter = opts.spaceAfter != null ? opts.spaceAfter : 60;
    const shading = opts.bg ? `<w:shd w:val="clear" w:color="auto" w:fill="${opts.bg}"/>` : '';

    return `<w:p>
      <w:pPr>${rtl}<w:jc w:val="${align}"/>${shading}<w:spacing w:before="${opts.spaceBefore || 0}" w:after="${spaceAfter}"/></w:pPr>
      <w:r>
        <w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/>${bold}<w:color w:val="${color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>${runRtl}</w:rPr>
        <w:t xml:space="preserve">${escXml(text)}</w:t>
      </w:r>
    </w:p>`;
  }

  function wCell(text, opts = {}) {
    const fill = opts.fill || 'FFFFFF';
    const borderCol = opts.borderColor || 'D5CEBD';
    const widthDxa = opts.width || 1200;
    const vAlign = opts.vAlign || 'center';
    const padTB = opts.padTB || 90;
    const padLR = opts.padLR || 90;
    return `<w:tc>
      <w:tcPr>
        <w:tcW w:w="${widthDxa}" w:type="dxa"/>
        <w:tcBorders>
          <w:top w:val="single" w:sz="4" w:color="${borderCol}"/>
          <w:bottom w:val="single" w:sz="4" w:color="${borderCol}"/>
          <w:left w:val="single" w:sz="4" w:color="${borderCol}"/>
          <w:right w:val="single" w:sz="4" w:color="${borderCol}"/>
        </w:tcBorders>
        <w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>
        <w:tcMar>
          <w:top w:w="${padTB}" w:type="dxa"/>
          <w:bottom w:w="${padTB}" w:type="dxa"/>
          <w:left w:w="${padLR}" w:type="dxa"/>
          <w:right w:w="${padLR}" w:type="dxa"/>
        </w:tcMar>
        <w:vAlign w:val="${vAlign}"/>
      </w:tcPr>
      ${wParagraph(text, {
        align: opts.align || 'center',
        size: opts.size || 9.5,
        color: opts.color || '141418',
        bold: opts.bold,
        font: opts.font || 'Tahoma',
        ltr: opts.ltr,
        spaceAfter: 0
      })}
    </w:tc>`;
  }

  async function downloadReportDOCX(params) {
    const { rows, meta, questionCount, lang = 'en', answerKey, includeBreakdown = true } = params;
    const stats = computeStats(rows, questionCount);
    const zip = new global.JSZip();

    const dateStr = meta.date || new Date().toLocaleDateString('ar-IQ');
    const subjectStr = meta.subject || 'غير محددة';
    const sectionStr = meta.section || 'متعددة / الكل';
    const choiceDesc = lang === 'ar' ? 'أ، ب، ج، د' : 'A, B, C, D';

    const bannerTable = `<w:tbl>
      <w:tblPr>
        <w:bidiVisual/>
        <w:tblW w:w="10080" w:type="dxa"/>
        <w:tblBorders>
          <w:bottom w:val="single" w:sz="24" w:color="D4AF37"/>
          <w:top w:val="none"/><w:left w:val="none"/><w:right w:val="none"/>
          <w:insideH w:val="none"/><w:insideV w:val="none"/>
        </w:tblBorders>
      </w:tblPr>
      <w:tr>
        ${wCell(`تقرير نتائج تصحيح الامتحان (MCQ) — نموذج ${questionCount} (${choiceDesc})`, { width: 5800, fill: '0E0E12', color: 'F5F1E6', bold: true, size: 11.5, align: 'right', borderColor: '0E0E12', padTB: 180, padLR: 180 })}
        ${wCell('Dr. MOHAMMED RAFID', { width: 4280, fill: '0E0E12', color: 'D4AF37', bold: true, size: 13.5, align: 'left', font: 'Georgia', ltr: true, borderColor: '0E0E12', padTB: 180, padLR: 180 })}
      </w:tr>
    </w:tbl>`;

    const metaTable = `<w:tbl>
      <w:tblPr><w:bidiVisual/><w:tblW w:w="10080" w:type="dxa"/></w:tblPr>
      <w:tr>
        ${wCell(`المادة الدراسية: ${subjectStr}`, { width: 3600, fill: 'F8F6F0', bold: true, size: 9.5, align: 'right' })}
        ${wCell(`الشعبة: ${sectionStr}`, { width: 3240, fill: 'F8F6F0', bold: true, size: 9.5, align: 'right' })}
        ${wCell(`التاريخ: ${dateStr}`, { width: 3240, fill: 'F8F6F0', bold: true, size: 9.5, align: 'right' })}
      </w:tr>
    </w:tbl>`;

    const statsTable = `<w:tbl>
      <w:tblPr><w:bidiVisual/><w:tblW w:w="10080" w:type="dxa"/></w:tblPr>
      <w:tr>
        ${wCell(`عدد الأوراق\n${stats.count}`, { width: 2016, fill: '141418', color: 'D4AF37', bold: true, size: 9.5, borderColor: '2A2A32' })}
        ${wCell(`المتوسط\n${stats.avg} / ${questionCount}`, { width: 2016, fill: 'F8F6F0', color: '141418', bold: true, size: 9.5, borderColor: 'D4AF37' })}
        ${wCell(`أعلى درجة\n${stats.max}`, { width: 2016, fill: 'ECFDF5', color: '047857', bold: true, size: 9.5, borderColor: 'A7F3D0' })}
        ${wCell(`أدنى درجة\n${stats.min}`, { width: 2016, fill: 'FEF2F2', color: 'B91C1C', bold: true, size: 9.5, borderColor: 'FECACA' })}
        ${wCell(`نسبة النجاح\n${stats.passRate}%`, { width: 2016, fill: 'FFFBEB', color: 'B45309', bold: true, size: 9.5, borderColor: 'FDE68A' })}
      </w:tr>
    </w:tbl>`;

    const colWidths = [520, 2320, 920, 1280, 680, 620, 680, 680, 1180, 1200];
    const headers = ['ت', 'اسم الطالب', 'الشعبة', 'المادة', 'صحيح', 'خطأ', 'متروك', 'مزدوج', 'الدرجة', 'التقدير'];
    const headerRow = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${headers.map((h, i) => wCell(h, {
      width: colWidths[i], fill: '141418', color: 'D4AF37', bold: true, size: 9.5,
      align: i === 1 ? 'right' : 'center', borderColor: '2A2A32', padTB: 110
    })).join('')}</w:tr>`;

    const bodyRows = rows.map((r, idx) => {
      const displaySerial = r.serial ? r.serial : (idx + 1);
      const g = r.grade;
      const bg = idx % 2 === 1 ? 'FAF8F2' : 'FFFFFF';
      const passed = g.percentage >= 50;
      const vals = [
        { t: String(displaySerial), bold: true },
        { t: r.studentName || `طالب ${displaySerial}`, bold: true, align: 'right' },
        { t: r.section || meta.section || '—' },
        { t: r.subject || meta.subject || '—' },
        { t: String(g.correctCount), color: '047857', bold: true },
        { t: String(g.wrongCount), color: 'B91C1C' },
        { t: String(g.blankCount), color: '475569' },
        { t: String(g.doubleCount), color: 'B45309' },
        { t: `${g.score} / ${questionCount}`, bold: true, fill: 'F5EFE0' },
        { t: getGradeLabel(g.percentage), bold: true, color: passed ? '047857' : 'B91C1C' }
      ];
      return `<w:tr>${vals.map((v, c) => wCell(v.t, {
        width: colWidths[c],
        fill: v.fill || bg,
        color: v.color || '141418',
        bold: v.bold,
        align: v.align || 'center',
        size: 9
      })).join('')}</w:tr>`;
    }).join('');

    const resultsTable = `<w:tbl>
      <w:tblPr><w:bidiVisual/><w:tblW w:w="10080" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr>
      ${headerRow}${bodyRows}
    </w:tbl>`;

    let breakdownXml = '';
    if (includeBreakdown && rows.length > 0) {
      const nameW = 2050;
      const scoreW = 680;
      const qW = Math.floor((10080 - nameW - scoreW) / questionCount);
      const qNums = Array.from({ length: questionCount }, (_, i) => i + 1);
      const bHead = `<w:tr><w:trPr><w:tblHeader/></w:trPr>
        ${wCell('ت · الطالب / المفتاح', { width: nameW, fill: '141418', color: 'D4AF37', bold: true, size: 7.5, align: 'right', borderColor: '2A2A32', padLR: 40 })}
        ${qNums.map((q) => wCell(`${q}(${optLabel(answerKey[q], lang)})`, { width: qW, fill: '141418', color: 'D4AF37', bold: true, size: 6.5, borderColor: '2A2A32', padLR: 12, padTB: 50 })).join('')}
        ${wCell('الدرجة', { width: scoreW, fill: '141418', color: 'D4AF37', bold: true, size: 7, borderColor: '2A2A32', padLR: 20 })}
      </w:tr>`;
      const bRows = rows.map((r, i) => {
        const displaySerial = r.serial ? r.serial : (i + 1);
        return `<w:tr>
          ${wCell(`${displaySerial}. ${r.studentName || `طالب ${displaySerial}`}`, { width: nameW, fill: i % 2 ? 'FAF8F2' : 'FFFFFF', size: 7.5, bold: true, align: 'right', padLR: 40, padTB: 50 })}
          ${r.grade.details.map((d) => {
            let t = '-'; let f = 'FFFFFF'; let col = '64748B';
            if (d.status === 'correct') { t = optLabel(d.detected[0], lang); f = 'ECFDF5'; col = '047857'; }
            else if (d.status === 'wrong') { t = optLabel(d.detected[0], lang); f = 'FEF2F2'; col = 'B91C1C'; }
            else if (d.status === 'double') { t = '×'; f = 'FFFBEB'; col = 'B45309'; }
            return wCell(t, { width: qW, fill: f, color: col, bold: true, size: 7, padLR: 10, padTB: 45 });
          }).join('')}
          ${wCell(String(r.grade.score), { width: scoreW, fill: 'F5EFE0', bold: true, size: 7.5, padLR: 20, padTB: 45 })}
        </w:tr>`;
      }).join('');

      breakdownXml = `
        ${wParagraph('تفصيل إجابات الطلاب مقارنة بمفتاح الحل (× = تظليل مزدوج، - = متروك)', { bold: true, size: 10.5, spaceBefore: 240, spaceAfter: 80 })}
        <w:tbl>
          <w:tblPr><w:bidiVisual/><w:tblW w:w="10080" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr>
          ${bHead}${bRows}
        </w:tbl>
      `;
    }

    const rulesNote = wParagraph(
      `قواعد التصحيح المعتمدة: ترك السؤال = صفر | التظليل المزدوج أو الخاطئ = صفر | الإجابة الصحيحة الواحدة = درجة واحدة فقط (الدرجة الكلية: ${questionCount}).`,
      { size: 8.5, color: '5E574A', spaceBefore: 200, spaceAfter: 120, bg: 'FAF8F2' }
    );

    const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bannerTable}
    ${wParagraph('', { spaceAfter: 80 })}
    ${metaTable}
    ${wParagraph('', { spaceAfter: 80 })}
    ${statsTable}
    ${wParagraph('جدول درجات الطلاب التفصيلي (حسب التسلسل في القائمة)', { bold: true, size: 11, spaceBefore: 220, spaceAfter: 90 })}
    ${resultsTable}
    ${rulesNote}
    ${breakdownXml}
    ${wParagraph(`تم الإصدار بواسطة نظام Dr. MOHAMMED RAFID لتصحيح أوراق الامتحان MCQ`, { size: 8, color: '7A7260', align: 'center', spaceBefore: 260, spaceAfter: 0 })}
    <w:sectPr>
      <w:bidi/>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="720" w:right="900" w:bottom="720" w:left="900" w:header="360" w:footer="360"/>
    </w:sectPr>
  </w:body>
</w:document>`;

    zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);

    zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);

    zip.file('word/document.xml', docXml);
    zip.file('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`);

    const blob = await zip.generateAsync({
      type: 'blob',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    });
    const safeSubj = (meta.subject || 'MCQ').replace(/[^\w\u0600-\u06FF-]+/g, '_');
    const filename = `Report_${safeSubj}_${questionCount}Q_Dr_Mohammed_Rafid.docx`;
    return saveBlob(blob, filename);
  }

  global.ExportEngine = {
    getGradeLabel,
    computeStats,
    downloadBubbleSheetPDF,
    downloadPersonalizedSheetsPDF,
    downloadReportPDF,
    downloadReportDOCX
  };
})(window);
