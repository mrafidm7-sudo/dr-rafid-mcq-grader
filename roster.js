/**
 * Student Roster Parser & Storage Manager for Dr. MOHAMMED RAFID MCQ Grader.
 *
 * Parses student lists (التسلسل، اسم الطالب، الشعبة) directly in the browser from:
 *   1. Word documents (.docx) via bundled JSZip (supports tables AND plain lists)
 *   2. PDF documents (.pdf) via bundled PDF.js text layer extraction
 *   3. Pasted plain text (WhatsApp, Excel tab-separated, numbered lines)
 *
 * Also persists saved rosters in localStorage so optical barcode serial numbers
 * automatically resolve back to real Student Names & Sections when scanned later!
 */
(function (global) {
  'use strict';

  const ROSTER_STORAGE_KEY = 'dr_rafid_mcq_rosters_v1';

  // Convert Arabic-Indic / Persian digits to standard 0-9
  function normalizeDigits(str) {
    return String(str || '')
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  }

  function cleanText(s) {
    return String(s || '')
      .replace(/\u200f|\u200e|\ufeff|\u00a0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const HEADER_STOP_WORDS = /^(ت|الرقم|تسلسل|التسلسل|#|no\.?|id|الاسم|اسم\s+الطالب|الاسم\s+الثلاثي|الاسم\s+الرباعي|اسم|name|student|الشعبة|الشعبه|الكروب|القسم|المادة|الصف|الملاحظات|notes|الدرجة)$/i;

  function isHeaderRow(cells) {
    const joined = cells.map(cleanText).filter(Boolean);
    if (!joined.length) return true;
    const headerHits = joined.filter((c) => HEADER_STOP_WORDS.test(c.replace(/[:\-]/g, '').trim()));
    return headerHits.length >= 1 && headerHits.length >= Math.ceil(joined.length * 0.5);
  }

  /**
   * Parses an array of string cells from a table row into { serial, name, section }.
   */
  function parseTableRowCells(rawCells) {
    const cells = rawCells.map((c) => cleanText(normalizeDigits(c))).filter(Boolean);
    if (!cells.length || isHeaderRow(cells)) return null;

    let serial = null;
    let name = '';
    let section = '';

    // Find pure integer cell (serial number)
    const remaining = [];
    cells.forEach((c) => {
      if (serial === null && /^\d{1,4}$/.test(c)) {
        serial = Number(c);
      } else {
        remaining.push(c);
      }
    });

    if (!remaining.length) return null;

    // Pick longest text cell containing letters as the student name
    let nameIdx = 0;
    let bestLen = -1;
    remaining.forEach((c, idx) => {
      const hasLetters = /[\u0600-\u06FFa-zA-Z]/.test(c);
      if (hasLetters && c.length > bestLen) {
        bestLen = c.length;
        nameIdx = idx;
      }
    });

    name = remaining[nameIdx];
    // Reject obvious non-name garbage (too short or header text)
    if (!name || name.length < 2 || !/[\u0600-\u06FFa-zA-Z]/.test(name) || HEADER_STOP_WORDS.test(name)) {
      return null;
    }

    // Any remaining short cell is likely Section (e.g. A, B, صباحي, مسائي)
    const others = remaining.filter((_, i) => i !== nameIdx);
    if (others.length > 0) {
      section = others[0].slice(0, 24);
    }

    return { serial, name, section };
  }

  /**
   * Parses a single text line (numbered or tab/comma separated) into { serial, name, section }.
   */
  function parseTextLine(line) {
    const cleaned = cleanText(normalizeDigits(line));
    if (!cleaned || cleaned.length < 2) return null;

    // If tab-separated (Excel/Word table paste) or pipe-separated
    if (cleaned.includes('\t') || cleaned.includes('|')) {
      const sep = cleaned.includes('\t') ? /\t+/ : /\|+/;
      return parseTableRowCells(cleaned.split(sep));
    }

    // Check common numbered list formats: "1. علي حسن", "1 - علي حسن", "1) علي حسن", "1 علي حسن"
    let rest = cleaned;
    let serial = null;
    const mStart = rest.match(/^(\d{1,4})\s*[\.\-\)\:\–\/]?\s+(.+)$/);
    if (mStart) {
      serial = Number(mStart[1]);
      rest = cleanText(mStart[2]);
    } else {
      // Sometimes RTL extraction puts the serial number at the end of the line
      const mEnd = rest.match(/^(.+?)\s+[\-\–\/]?\s*(\d{1,4})$/);
      if (mEnd && /[\u0600-\u06FFa-zA-Z]{2,}/.test(mEnd[1])) {
        rest = cleanText(mEnd[1]);
        serial = Number(mEnd[2]);
      }
    }

    // Ignore pure header lines
    if (HEADER_STOP_WORDS.test(rest)) return null;
    if (!/[\u0600-\u06FFa-zA-Z]/.test(rest)) return null;

    // Optional trailing section after comma/dash/slash
    let section = '';
    const secParts = rest.split(/\s*[,،\/]\s*|\s+-\s+/);
    let name = cleanText(secParts[0]);
    if (secParts.length > 1 && secParts[1].length <= 20) {
      section = cleanText(secParts[1]);
    }

    // Clean leftover punctuation on name
    name = name.replace(/^[\.\-\)\:\,\s]+|[\.\-\(\:\,\s]+$/g, '').trim();
    if (name.length < 2 || HEADER_STOP_WORDS.test(name)) return null;

    return { serial, name, section };
  }

  /**
   * Assigns sequential fallback serial numbers where missing and guarantees uniqueness.
   */
  function normalizeRosterEntries(rawList, defaultSection = '') {
    const used = new Set();
    let nextSerial = 1;
    const result = [];

    rawList.forEach((item) => {
      if (!item || !item.name) return;
      let s = Number(item.serial);
      if (!Number.isFinite(s) || s <= 0 || s > 4095 || used.has(s)) {
        while (used.has(nextSerial)) nextSerial++;
        s = nextSerial;
      }
      used.add(s);
      if (s >= nextSerial) nextSerial = s + 1;
      result.push({
        serial: s,
        name: cleanText(item.name),
        section: cleanText(item.section || defaultSection || '')
      });
    });

    result.sort((a, b) => a.serial - b.serial);
    return result;
  }

  /**
   * Parses plain pasted text (multiple lines) into normalized student entries.
   */
  function parsePlainText(text, defaultSection = '') {
    const lines = String(text || '').split(/\r?\n/);
    const parsed = [];
    lines.forEach((line) => {
      const entry = parseTextLine(line);
      if (entry) parsed.push(entry);
    });
    return normalizeRosterEntries(parsed, defaultSection);
  }

  /**
   * Parses a Word (.docx) File directly via bundled JSZip + DOMParser.
   * Extracts table rows (<w:tr>) first, then non-table paragraphs (<w:p>).
   */
  async function parseDocxFile(file, defaultSection = '') {
    if (!global.JSZip) {
      throw new Error('مكتبة قراءة Word غير متاحة حالياً');
    }
    const buf = await file.arrayBuffer();
    const zip = await global.JSZip.loadAsync(buf);
    const docEntry = zip.file('word/document.xml');
    if (!docEntry) {
      throw new Error('صيغة ملف Word غير صالحة. يرجى استخدام ملف .docx وليس .doc القديم.');
    }
    const xmlStr = await docEntry.async('text');
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlStr, 'application/xml');

    const parsed = [];
    const getText = (node) => {
      const tNodes = node.getElementsByTagName('w:t');
      let out = '';
      for (let i = 0; i < tNodes.length; i++) out += tNodes[i].textContent || '';
      return cleanText(out);
    };

    // Prefer structured table rows (<w:tbl> -> <w:tr> -> <w:tc>)
    const tableRows = xmlDoc.getElementsByTagName('w:tr');
    const usedParagraphs = new Set();
    for (let r = 0; r < tableRows.length; r++) {
      const tr = tableRows[r];
      const tcs = tr.getElementsByTagName('w:tc');
      const cells = [];
      for (let c = 0; c < tcs.length; c++) {
        cells.push(getText(tcs[c]));
        const ps = tcs[c].getElementsByTagName('w:p');
        for (let p = 0; p < ps.length; p++) usedParagraphs.add(ps[p]);
      }
      const entry = parseTableRowCells(cells);
      if (entry) parsed.push(entry);
    }

    // Also inspect paragraphs outside tables
    const paragraphs = xmlDoc.getElementsByTagName('w:p');
    for (let p = 0; p < paragraphs.length; p++) {
      if (usedParagraphs.has(paragraphs[p])) continue;
      const line = getText(paragraphs[p]);
      if (!line) continue;
      const entry = parseTextLine(line);
      if (entry) parsed.push(entry);
    }

    return {
      students: normalizeRosterEntries(parsed, defaultSection),
      warning: parsed.length === 0
        ? 'لم يتم العثور على أسماء داخل ملف Word. تأكد من أن الملف يحتوي على جدول أو قائمة أسماء.'
        : ''
    };
  }

  /**
   * Parses a PDF File text layer via bundled PDF.js.
   */
  async function parsePdfFile(file, defaultSection = '') {
    if (!global.pdfjsLib) {
      throw new Error('مكتبة قراءة PDF غير متاحة حالياً');
    }
    const buf = await file.arrayBuffer();
    const pdf = await global.pdfjsLib.getDocument({ data: buf }).promise;
    const allLines = [];

    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const textContent = await page.getTextContent();
      if (!textContent.items || !textContent.items.length) continue;

      // Group items into horizontal lines by Y coordinate
      const lineBuckets = [];
      textContent.items.forEach((item) => {
        const str = cleanText(item.str);
        if (!str) return;
        const y = Math.round(item.transform[5] / 5) * 5;
        const x = item.transform[4];
        let bucket = lineBuckets.find((b) => Math.abs(b.y - y) <= 6);
        if (!bucket) {
          bucket = { y, items: [] };
          lineBuckets.push(bucket);
        }
        bucket.items.push({ x, str });
      });

      // Top to bottom
      lineBuckets.sort((a, b) => b.y - a.y);

      lineBuckets.forEach((bucket) => {
        const joinedRaw = bucket.items.map((i) => i.str).join(' ');
        const hasArabic = /[\u0600-\u06FF]/.test(joinedRaw);
        // Sort right-to-left when line contains Arabic so columns align logically
        bucket.items.sort((a, b) => (hasArabic ? b.x - a.x : a.x - b.x));
        const cells = bucket.items.map((i) => i.str).filter(Boolean);
        allLines.push(cells);
      });
    }

    const parsed = [];
    allLines.forEach((cells) => {
      if (cells.length >= 2) {
        const rowEntry = parseTableRowCells(cells);
        if (rowEntry) {
          parsed.push(rowEntry);
          return;
        }
      }
      const lineEntry = parseTextLine(cells.join(' '));
      if (lineEntry) parsed.push(lineEntry);
    });

    const students = normalizeRosterEntries(parsed, defaultSection);
    let warning = '';
    if (allLines.length === 0) {
      warning = 'هذا الملف عبارة عن صورة ممسوحة بدون طبقة نصية. يمكنك نسخ الأسماء ولصقها يدوياً أو رفع ملف Word (.docx).';
    } else if (students.length === 0) {
      warning = 'تعذر استخراج أسماء واضحة من ملف PDF. جرّب ملف Word (.docx) أو الصق القائمة في المربع أدناه.';
    } else {
      warning = 'تم استخراج الأسماء من ملف PDF — يُنصح بمراجعة سريعة للأسماء العربية والتسلسلات قبل طباعة الأوراق.';
    }

    return { students, warning };
  }

  /**
   * Unified entry point for importing either .docx or .pdf roster file.
   */
  async function parseRosterFile(file, defaultSection = '') {
    const lower = (file.name || '').toLowerCase();
    if (lower.endsWith('.docx')) {
      return parseDocxFile(file, defaultSection);
    }
    if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
      return parsePdfFile(file, defaultSection);
    }
    if (lower.endsWith('.txt') || lower.endsWith('.csv')) {
      const txt = await file.text();
      return { students: parsePlainText(txt, defaultSection), warning: '' };
    }
    if (lower.endsWith('.doc')) {
      throw new Error('ملف .doc القديم غير مدعوم مباشرة — افتحه في Word واحفظه بصيغة .docx أو PDF ثم ارفعه مجدداً.');
    }
    throw new Error('يرجى رفع ملف بصيغة Word (.docx) أو PDF أو TXT/CSV.');
  }

  // ==================== LOCAL STORAGE PERSISTENCE ====================
  function getSavedRosters() {
    try {
      return JSON.parse(localStorage.getItem(ROSTER_STORAGE_KEY) || '[]');
    } catch {
      return [];
    }
  }

  function saveRoster(roster) {
    const list = getSavedRosters();
    const id = roster.id || ('rst_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
    const record = {
      id,
      title: cleanText(roster.title) || `${roster.subject || 'قائمة طلبة'} — ${roster.section || 'عام'}`,
      model: Number(roster.model) || 10,
      lang: roster.lang === 'ar' ? 'ar' : 'en',
      subject: cleanText(roster.subject || ''),
      section: cleanText(roster.section || ''),
      date: roster.date || new Date().toISOString().slice(0, 10),
      students: normalizeRosterEntries(roster.students || [], roster.section || ''),
      savedAt: new Date().toISOString()
    };

    const existingIdx = list.findIndex((x) => x.id === id);
    if (existingIdx >= 0) list[existingIdx] = record;
    else list.unshift(record);

    try {
      localStorage.setItem(ROSTER_STORAGE_KEY, JSON.stringify(list.slice(0, 25)));
    } catch {
      // Storage full fallback
    }
    return record;
  }

  function deleteRoster(id) {
    const next = getSavedRosters().filter((r) => r.id !== id);
    localStorage.setItem(ROSTER_STORAGE_KEY, JSON.stringify(next));
  }

  /**
   * Matches a decoded optical barcode serial number to a student inside the active roster
   * (or falls back to searching all saved rosters matching the same model/language).
   */
  function findStudentBySerial(serial, activeRoster, model, lang) {
    const s = Number(serial);
    if (!Number.isFinite(s) || s <= 0) return null;

    if (activeRoster && Array.isArray(activeRoster.students)) {
      const hit = activeRoster.students.find((st) => Number(st.serial) === s);
      if (hit) {
        return {
          serial: hit.serial,
          name: hit.name,
          section: hit.section || activeRoster.section || '',
          subject: activeRoster.subject || '',
          rosterTitle: activeRoster.title || ''
        };
      }
    }

    // Fallback: search saved rosters (matching model & lang first, then any)
    const saved = getSavedRosters();
    const candidates = saved.filter((r) => r.model === Number(model) && r.lang === lang);
    const pool = candidates.length ? candidates : saved;
    for (const r of pool) {
      const hit = (r.students || []).find((st) => Number(st.serial) === s);
      if (hit) {
        return {
          serial: hit.serial,
          name: hit.name,
          section: hit.section || r.section || '',
          subject: r.subject || '',
          rosterTitle: r.title || ''
        };
      }
    }

    return null;
  }

  global.RosterManager = {
    normalizeDigits,
    parsePlainText,
    parseDocxFile,
    parsePdfFile,
    parseRosterFile,
    normalizeRosterEntries,
    getSavedRosters,
    saveRoster,
    deleteRoster,
    findStudentBySerial
  };
})(window);
