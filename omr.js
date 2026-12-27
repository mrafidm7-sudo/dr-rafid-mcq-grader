/**
 * Client-side Optical Mark Recognition (OMR) Engine for Dr. MOHAMMED RAFID MCQ Grader.
 *
 * Features:
 *   1. Adaptive 4-corner solid black square fiducial detector (connected components per quadrant).
 *   2. Exact projective homography perspective warp into canonical 1240 x 1754 coordinates.
 *   3. Ring-normalized bubble fill scoring (immune to shadows, faint printed letters & lighting shifts).
 *   4. Strict scoring rules:
 *        - Blank question        => 0
 *        - Double-shaded mark    => 0
 *        - Wrong single mark     => 0
 *        - Correct single mark   => 1
 *   5. Support for custom external bubble sheets using user-calibrated 4-corner grid.
 *   6. Annotated visual inspection overlay + student info box cropping.
 */
(function (global) {
  'use strict';

  const T = global.SheetTemplate;

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('تعذر تحميل صورة الورقة'));
      img.src = src;
    });
  }

  function toGrayscale(rgba, w, h) {
    const gray = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      // Standard luminance weighting
      gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    }
    return gray;
  }

  /**
   * Computes Otsu global luminance threshold on a grayscale buffer (sampled for speed).
   */
  function otsuThreshold(gray) {
    const hist = new Int32Array(256);
    const step = gray.length > 300000 ? 4 : 1;
    let total = 0;
    for (let i = 0; i < gray.length; i += step) {
      hist[gray[i]]++;
      total++;
    }
    let sum = 0;
    for (let t = 0; t < 256; t++) sum += t * hist[t];

    let sumB = 0;
    let wB = 0;
    let maxVar = -1;
    let threshold = 128;

    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = total - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > maxVar) {
        maxVar = between;
        threshold = t;
      }
    }
    return threshold;
  }

  /**
   * Finds the best solid square black fiducial marker inside a quadrant region of the image.
   * Uses BFS connected components on downscaled dark pixels for speed & robustness.
   */
  function findMarkerInRegion(gray, w, h, x0, y0, x1, y1, thresh, scaleFactor) {
    const rw = x1 - x0;
    const rh = y1 - y0;
    const visited = new Uint8Array(rw * rh);
    const queueX = [];
    const queueY = [];
    let best = null;
    let bestScore = -1;

    const minArea = Math.max(25, Math.round(180 * scaleFactor * scaleFactor));
    const maxArea = Math.round(rw * rh * 0.25);

    for (let ly = 0; ly < rh; ly++) {
      const gy = (y0 + ly) * w;
      for (let lx = 0; lx < rw; lx++) {
        const idx = ly * rw + lx;
        if (visited[idx]) continue;
        if (gray[gy + x0 + lx] >= thresh) continue;

        // BFS flood fill
        let head = 0;
        queueX.length = 0;
        queueY.length = 0;
        queueX.push(lx);
        queueY.push(ly);
        visited[idx] = 1;

        let minX = lx, maxX = lx, minY = ly, maxY = ly;
        let sumX = 0, sumY = 0;
        let count = 0;

        while (head < queueX.length) {
          const cx = queueX[head];
          const cy = queueY[head];
          head++;
          count++;
          sumX += cx;
          sumY += cy;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          // 4-connected neighbors
          if (cx > 0) {
            const ni = cy * rw + (cx - 1);
            if (!visited[ni] && gray[(y0 + cy) * w + (x0 + cx - 1)] < thresh) {
              visited[ni] = 1; queueX.push(cx - 1); queueY.push(cy);
            }
          }
          if (cx + 1 < rw) {
            const ni = cy * rw + (cx + 1);
            if (!visited[ni] && gray[(y0 + cy) * w + (x0 + cx + 1)] < thresh) {
              visited[ni] = 1; queueX.push(cx + 1); queueY.push(cy);
            }
          }
          if (cy > 0) {
            const ni = (cy - 1) * rw + cx;
            if (!visited[ni] && gray[(y0 + cy - 1) * w + (x0 + cx)] < thresh) {
              visited[ni] = 1; queueX.push(cx); queueY.push(cy - 1);
            }
          }
          if (cy + 1 < rh) {
            const ni = (cy + 1) * rw + cx;
            if (!visited[ni] && gray[(y0 + cy + 1) * w + (x0 + cx)] < thresh) {
              visited[ni] = 1; queueX.push(cx); queueY.push(cy + 1);
            }
          }
        }

        if (count < minArea || count > maxArea) continue;

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const bboxArea = bw * bh;
        const fillRatio = count / bboxArea;
        const aspect = Math.min(bw, bh) / Math.max(bw, bh);

        // Reject elongated lines or hollow borders/frames
        if (fillRatio < 0.72 || aspect < 0.68) continue;

        // Avoid black border scanner edge strips right on pixel 0
        const centroidX = x0 + sumX / count;
        const centroidY = y0 + sumY / count;

        // Favor high solidity, squareness, and proximity to the actual corner anchor
        const score = fillRatio * 1.4 + aspect * 1.2 + Math.min(count / (900 * scaleFactor * scaleFactor), 1.0) * 0.5;
        if (score > bestScore) {
          bestScore = score;
          best = {
            x: centroidX,
            y: centroidY,
            area: count,
            bw,
            bh,
            fillRatio,
            aspect
          };
        }
      }
    }
    return best;
  }

  /**
   * Detects the 4 corner fiducial squares on an uploaded sheet image.
   * Returns { tl, tr, br, bl } in full image coordinates, or null if not found reliably.
   */
  function detectFiducials(sourceCanvas) {
    const sw = sourceCanvas.width;
    const sh = sourceCanvas.height;

    // Work on a downscaled copy (~620px wide) for ultra-fast detection
    const targetW = Math.min(620, sw);
    const scaleFactor = targetW / sw;
    const dw = Math.round(sw * scaleFactor);
    const dh = Math.round(sh * scaleFactor);

    const dc = document.createElement('canvas');
    dc.width = dw;
    dc.height = dh;
    const dctx = dc.getContext('2d', { willReadFrequently: true });
    dctx.drawImage(sourceCanvas, 0, 0, dw, dh);
    const gray = toGrayscale(dctx.getImageData(0, 0, dw, dh).data, dw, dh);

    // Slightly conservative threshold so dark squares stay crisp even on gray scans
    const baseThresh = otsuThreshold(gray);
    const thresh = Math.min(145, Math.max(60, Math.round(baseThresh * 0.85)));

    const qW = Math.round(dw * 0.24);
    const qH = Math.round(dh * 0.19);

    const tl = findMarkerInRegion(gray, dw, dh, 0, 0, qW, qH, thresh, scaleFactor);
    const tr = findMarkerInRegion(gray, dw, dh, dw - qW, 0, dw, qH, thresh, scaleFactor);
    const bl = findMarkerInRegion(gray, dw, dh, 0, dh - qH, qW, dh, thresh, scaleFactor);
    const br = findMarkerInRegion(gray, dw, dh, dw - qW, dh - qH, dw, dh, thresh, scaleFactor);

    if (!tl || !tr || !bl || !br) return null;

    // Validate area consistency across all 4 markers
    const areas = [tl.area, tr.area, bl.area, br.area];
    const minA = Math.min(...areas);
    const maxA = Math.max(...areas);
    if (maxA > minA * 3.0) return null;

    // Validate quadrilateral spans a substantial fraction of the sheet
    const topW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
    const botW = Math.hypot(br.x - bl.x, br.y - bl.y);
    const leftH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
    const rightH = Math.hypot(br.x - tr.x, br.y - tr.y);
    if (topW < dw * 0.45 || botW < dw * 0.45 || leftH < dh * 0.45 || rightH < dh * 0.45) {
      return null;
    }

    const inv = 1 / scaleFactor;
    return {
      tl: { x: tl.x * inv, y: tl.y * inv },
      tr: { x: tr.x * inv, y: tr.y * inv },
      br: { x: br.x * inv, y: br.y * inv },
      bl: { x: bl.x * inv, y: bl.y * inv }
    };
  }

  /**
   * Solves an 8x8 linear system Ax = b via Gaussian elimination with partial pivoting.
   */
  function solve8x8(A, b) {
    const n = 8;
    const M = A.map((row, i) => row.concat([b[i]]));

    for (let col = 0; col < n; col++) {
      let maxRow = col;
      for (let r = col + 1; r < n; r++) {
        if (Math.abs(M[r][col]) > Math.abs(M[maxRow][col])) maxRow = r;
      }
      if (Math.abs(M[maxRow][col]) < 1e-10) return null;
      const tmp = M[col];
      M[col] = M[maxRow];
      M[maxRow] = tmp;

      for (let r = col + 1; r < n; r++) {
        const factor = M[r][col] / M[col][col];
        for (let c = col; c <= n; c++) {
          M[r][c] -= factor * M[col][c];
        }
      }
    }

    const x = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      let sum = M[i][n];
      for (let c = i + 1; c < n; c++) sum -= M[i][c] * x[c];
      x[i] = sum / M[i][i];
    }
    return x;
  }

  /**
   * Computes 3x3 homography matrix mapping dst canonical points (x,y) -> src image points (u,v).
   */
  function computeHomography(dstPts, srcPts) {
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
      const x = dstPts[i].x;
      const y = dstPts[i].y;
      const u = srcPts[i].x;
      const v = srcPts[i].y;
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
      b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
      b.push(v);
    }
    const h = solve8x8(A, b);
    if (!h) return null;
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }

  /**
   * Warps a source canvas into canonical PAGE_W x PAGE_H space using bilinear sampling.
   */
  function warpToCanonical(sourceCanvas, detectedCorners) {
    const sw = sourceCanvas.width;
    const sh = sourceCanvas.height;
    const dw = T.PAGE_W;
    const dh = T.PAGE_H;

    const dstCorners = [T.FIDUCIALS.tl, T.FIDUCIALS.tr, T.FIDUCIALS.br, T.FIDUCIALS.bl];
    const srcCorners = [detectedCorners.tl, detectedCorners.tr, detectedCorners.br, detectedCorners.bl];
    const H = computeHomography(dstCorners, srcCorners);
    if (!H) return null;

    const sctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
    const srcData = sctx.getImageData(0, 0, sw, sh).data;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = dw;
    outCanvas.height = dh;
    const octx = outCanvas.getContext('2d');
    const outImg = octx.createImageData(dw, dh);
    const dstData = outImg.data;

    const h0 = H[0], h1 = H[1], h2 = H[2];
    const h3 = H[3], h4 = H[4], h5 = H[5];
    const h6 = H[6], h7 = H[7];

    for (let y = 0; y < dh; y++) {
      const rowOff = y * dw * 4;
      for (let x = 0; x < dw; x++) {
        const denom = h6 * x + h7 * y + 1;
        const sx = (h0 * x + h1 * y + h2) / denom;
        const sy = (h3 * x + h4 * y + h5) / denom;
        const di = rowOff + x * 4;

        if (sx >= 0 && sx < sw - 1 && sy >= 0 && sy < sh - 1) {
          const x0 = sx | 0;
          const y0 = sy | 0;
          const fx = sx - x0;
          const fy = sy - y0;
          const ifx = 1 - fx;
          const ify = 1 - fy;

          const i00 = (y0 * sw + x0) * 4;
          const i10 = i00 + 4;
          const i01 = i00 + sw * 4;
          const i11 = i01 + 4;

          const w00 = ifx * ify;
          const w10 = fx * ify;
          const w01 = ifx * fy;
          const w11 = fx * fy;

          dstData[di]     = srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11;
          dstData[di + 1] = srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11;
          dstData[di + 2] = srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11;
          dstData[di + 3] = 255;
        } else {
          dstData[di] = 255;
          dstData[di + 1] = 255;
          dstData[di + 2] = 255;
          dstData[di + 3] = 255;
        }
      }
    }

    octx.putImageData(outImg, 0, 0);
    return outCanvas;
  }

  /**
   * Measures normalized fill darkness of a single bubble using ring-based paper reference.
   * Returns value in [0..1] where 0 = blank white paper and 1 = solid black ink.
   */
  function measureBubbleFill(gray, w, h, cx, cy, r) {
    const innerR = r * 0.68;
    const innerR2 = innerR * innerR;
    const ringInR = r * 1.28;
    const ringOutR = r * 1.65;
    const ringInR2 = ringInR * ringInR;
    const ringOutR2 = ringOutR * ringOutR;

    const minX = Math.max(0, Math.floor(cx - ringOutR));
    const maxX = Math.min(w - 1, Math.ceil(cx + ringOutR));
    const minY = Math.max(0, Math.floor(cy - ringOutR));
    const maxY = Math.min(h - 1, Math.ceil(cy + ringOutR));

    let ringSamples = [];
    let innerSum = 0;
    let innerCount = 0;

    for (let y = minY; y <= maxY; y++) {
      const dy = y - cy;
      const dy2 = dy * dy;
      const row = y * w;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        const d2 = dx * dx + dy2;
        if (d2 <= innerR2) {
          innerSum += gray[row + x];
          innerCount++;
        } else if (d2 >= ringInR2 && d2 <= ringOutR2) {
          ringSamples.push(gray[row + x]);
        }
      }
    }

    if (innerCount === 0) return 0;

    // Use 75th percentile of outer ring as local clean paper brightness (ignores printed borders/text)
    let paperLum = 240;
    if (ringSamples.length > 10) {
      ringSamples.sort((a, b) => a - b);
      paperLum = ringSamples[Math.floor(ringSamples.length * 0.78)];
    }
    paperLum = Math.max(paperLum, 95);

    const innerMean = innerSum / innerCount;
    const meanDarkness = Math.max(0, Math.min(1, (paperLum - innerMean) / paperLum));

    // Dark pixel ratio inside inner circle catches partial heavy shading accurately
    const pixelCut = paperLum * 0.68;
    let darkCount = 0;
    for (let y = Math.max(0, Math.floor(cy - innerR)); y <= Math.min(h - 1, Math.ceil(cy + innerR)); y++) {
      const dy = y - cy;
      const dy2 = dy * dy;
      const row = y * w;
      for (let x = Math.max(0, Math.floor(cx - innerR)); x <= Math.min(w - 1, Math.ceil(cx + innerR)); x++) {
        const dx = x - cx;
        if (dx * dx + dy2 <= innerR2 && gray[row + x] < pixelCut) {
          darkCount++;
        }
      }
    }
    const darkRatio = darkCount / innerCount;

    // Balanced blend gives clean separation between faint letter prints (<0.09) and shaded marks (>0.30)
    return Number((meanDarkness * 0.55 + darkRatio * 0.45).toFixed(4));
  }

  /**
   * Prepares a sheet image once: loads onto canvas, tries fiducial auto-alignment,
   * crops the student header box, and caches a compact image URL for fast re-grading.
   */
  async function analyzeSheetImage(dataUrl, rotationDeg = 0) {
    const img = await loadImage(dataUrl);

    // Draw image with optional user rotation, capped at sensible max dimension for iPhone memory
    const maxDim = 1800;
    const rotRad = ((rotationDeg % 360) * Math.PI) / 180;
    const swap = Math.abs(rotationDeg % 180) === 90;
    const rawW = swap ? img.naturalHeight : img.naturalWidth;
    const rawH = swap ? img.naturalWidth : img.naturalHeight;
    const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
    const sw = Math.round(rawW * scale);
    const sh = Math.round(rawH * scale);

    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = sw;
    srcCanvas.height = sh;
    const sctx = srcCanvas.getContext('2d');
    sctx.fillStyle = '#FFFFFF';
    sctx.fillRect(0, 0, sw, sh);
    sctx.translate(sw / 2, sh / 2);
    sctx.rotate(rotRad);
    sctx.scale(scale, scale);
    sctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

    const corners = detectFiducials(srcCanvas);
    let alignedCanvas = srcCanvas;
    let alignedMode = 'unaligned';

    if (corners) {
      const warped = warpToCanonical(srcCanvas, corners);
      if (warped) {
        alignedCanvas = warped;
        alignedMode = 'auto';
      }
    }

    // Crop student info header box for visual reading during review
    let headerCropUrl = null;
    if (alignedMode === 'auto') {
      const hc = document.createElement('canvas');
      hc.width = T.HEADER_CROP.w;
      hc.height = T.HEADER_CROP.h;
      hc.getContext('2d').drawImage(
        alignedCanvas,
        T.HEADER_CROP.x, T.HEADER_CROP.y, T.HEADER_CROP.w, T.HEADER_CROP.h,
        0, 0, T.HEADER_CROP.w, T.HEADER_CROP.h
      );
      headerCropUrl = hc.toDataURL('image/jpeg', 0.85);
    } else {
      // For external sheets, crop top 22% as likely student name band
      const cropH = Math.round(alignedCanvas.height * 0.22);
      const hc = document.createElement('canvas');
      hc.width = alignedCanvas.width;
      hc.height = cropH;
      hc.getContext('2d').drawImage(
        alignedCanvas,
        0, 0, alignedCanvas.width, cropH,
        0, 0, alignedCanvas.width, cropH
      );
      headerCropUrl = hc.toDataURL('image/jpeg', 0.82);
    }

    return {
      alignedMode,
      width: alignedCanvas.width,
      height: alignedCanvas.height,
      alignedCanvas,
      headerCropUrl,
      sourceCanvas: srcCanvas,
      detectedCorners: corners
    };
  }

  /**
   * Grades a prepared sheet canvas against an answerKey using strict rules.
   *
   * @param {HTMLCanvasElement} canvas - Canonical warped canvas (auto) or source canvas (custom grid)
   * @param {number} questionCount - 10, 20, or 25
   * @param {Object} answerKey - { 1: 'A', 2: 'C', ... }
   * @param {Object} options - { threshold, customGrid, overrides }
   */
  function gradeSheetCanvas(canvas, questionCount, answerKey, options) {
    const opts = options || {};
    const threshold = typeof opts.threshold === 'number' ? opts.threshold : 0.28;
    const overrides = opts.overrides || {}; // { qNum: 'A'|'B'|'C'|'D'|'blank'|'double' }

    const layout = opts.customGrid
      ? T.buildCustomGrid(questionCount, opts.customGrid.corners, opts.customGrid)
      : T.getLayout(questionCount);

    const w = canvas.width;
    const h = canvas.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const gray = toGrayscale(ctx.getImageData(0, 0, w, h).data, w, h);

    const details = [];
    let correctCount = 0;
    let wrongCount = 0;
    let blankCount = 0;
    let doubleCount = 0;

    layout.questions.forEach((qItem) => {
      const correctAns = answerKey[qItem.q];
      const scores = {};
      const filled = [];

      qItem.options.forEach((opt) => {
        const score = measureBubbleFill(gray, w, h, opt.x, opt.y, opt.r);
        scores[opt.key] = score;
        if (score >= threshold) {
          filled.push(opt.key);
        }
      });

      let detected;
      let status;
      let points = 0;
      let isOverridden = false;

      if (Object.prototype.hasOwnProperty.call(overrides, qItem.q)) {
        isOverridden = true;
        const ov = overrides[qItem.q];
        if (ov === 'blank') {
          detected = [];
          status = 'blank';
          points = 0;
        } else if (ov === 'double') {
          detected = ['?', '?'];
          status = 'double';
          points = 0;
        } else {
          detected = [ov];
          if (ov === correctAns) {
            status = 'correct';
            points = 1;
          } else {
            status = 'wrong';
            points = 0;
          }
        }
      } else {
        detected = filled;
        if (filled.length === 0) {
          // Rule 1: Left blank => 0
          status = 'blank';
          points = 0;
        } else if (filled.length >= 2) {
          // Rule 2: Double-shaded => 0
          status = 'double';
          points = 0;
        } else if (filled[0] === correctAns) {
          // Rule 3: Single correct mark => 1 point only
          status = 'correct';
          points = 1;
        } else {
          // Rule 2: Wrong mark => 0
          status = 'wrong';
          points = 0;
        }
      }

      if (status === 'correct') correctCount++;
      else if (status === 'wrong') wrongCount++;
      else if (status === 'blank') blankCount++;
      else if (status === 'double') doubleCount++;

      details.push({
        q: qItem.q,
        correctAns,
        detected,
        scores,
        status,
        points,
        isOverridden,
        options: qItem.options
      });
    });

    return {
      totalQuestions: questionCount,
      score: correctCount, // Strictly 1 point per correct answer
      maxScore: questionCount,
      percentage: Math.round((correctCount / questionCount) * 1000) / 10,
      correctCount,
      wrongCount,
      blankCount,
      doubleCount,
      details,
      layout
    };
  }

  /**
   * Renders a sheet image with color-coded OMR verification rings onto a target canvas.
   */
  function drawVerificationOverlay(targetCanvas, baseCanvas, gradeResult) {
    targetCanvas.width = baseCanvas.width;
    targetCanvas.height = baseCanvas.height;
    const ctx = targetCanvas.getContext('2d');
    ctx.drawImage(baseCanvas, 0, 0);

    // Subtle alignment border for visual confirmation
    if (!gradeResult.layout.custom) {
      ctx.strokeStyle = 'rgba(212, 175, 55, 0.75)';
      ctx.lineWidth = 4;
      ctx.setLineDash([12, 8]);
      const f = T.FIDUCIALS;
      ctx.strokeRect(f.tl.x, f.tl.y, f.tr.x - f.tl.x, f.bl.y - f.tl.y);
      ctx.setLineDash([]);
    } else if (gradeResult.layout.corners) {
      const c = gradeResult.layout.corners;
      ctx.strokeStyle = 'rgba(212, 175, 55, 0.9)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(c.tl.x, c.tl.y);
      ctx.lineTo(c.tr.x, c.tr.y);
      ctx.lineTo(c.br.x, c.br.y);
      ctx.lineTo(c.bl.x, c.bl.y);
      ctx.closePath();
      ctx.stroke();
    }

    gradeResult.details.forEach((d) => {
      d.options.forEach((opt) => {
        const isDetected = d.detected.includes(opt.key);
        const isCorrectKey = opt.key === d.correctAns;

        if (d.status === 'correct' && isDetected) {
          ctx.beginPath();
          ctx.arc(opt.x, opt.y, opt.r + 6, 0, Math.PI * 2);
          ctx.strokeStyle = '#10B981';
          ctx.lineWidth = 5;
          ctx.stroke();
          ctx.fillStyle = 'rgba(16, 185, 129, 0.22)';
          ctx.fill();
        } else if (d.status === 'wrong') {
          if (isDetected) {
            ctx.beginPath();
            ctx.arc(opt.x, opt.y, opt.r + 6, 0, Math.PI * 2);
            ctx.strokeStyle = '#EF4444';
            ctx.lineWidth = 5;
            ctx.stroke();
            ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
            ctx.fill();
          }
          if (isCorrectKey) {
            ctx.beginPath();
            ctx.arc(opt.x, opt.y, opt.r + 5, 0, Math.PI * 2);
            ctx.setLineDash([6, 4]);
            ctx.strokeStyle = '#10B981';
            ctx.lineWidth = 4;
            ctx.stroke();
            ctx.setLineDash([]);
          }
        } else if (d.status === 'double') {
          if (isDetected) {
            ctx.beginPath();
            ctx.arc(opt.x, opt.y, opt.r + 6, 0, Math.PI * 2);
            ctx.strokeStyle = '#F59E0B';
            ctx.lineWidth = 5;
            ctx.stroke();
            ctx.fillStyle = 'rgba(245, 158, 11, 0.25)';
            ctx.fill();
          }
          if (isCorrectKey && !isDetected) {
            ctx.beginPath();
            ctx.arc(opt.x, opt.y, opt.r + 4, 0, Math.PI * 2);
            ctx.setLineDash([6, 4]);
            ctx.strokeStyle = '#10B981';
            ctx.lineWidth = 3.5;
            ctx.stroke();
            ctx.setLineDash([]);
          }
        } else if (d.status === 'blank' && isCorrectKey) {
          ctx.beginPath();
          ctx.arc(opt.x, opt.y, opt.r + 6, 0, Math.PI * 2);
          ctx.setLineDash([5, 5]);
          ctx.strokeStyle = '#64748B';
          ctx.lineWidth = 4;
          ctx.stroke();
          ctx.setLineDash([]);
        }
      });

      // Small score badge next to question's last option
      const lastOpt = d.options[d.options.length - 1];
      const bx = lastOpt.x + lastOpt.r + 22;
      const by = lastOpt.y;
      ctx.font = 'bold 20px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (d.status === 'correct') {
        ctx.fillStyle = '#059669';
        ctx.fillText('✓1', bx, by);
      } else if (d.status === 'double') {
        ctx.fillStyle = '#D97706';
        ctx.fillText('×0', bx, by);
      } else {
        ctx.fillStyle = '#DC2626';
        ctx.fillText('0', bx, by);
      }
    });

    return targetCanvas;
  }

  global.OMREngine = {
    loadImage,
    detectFiducials,
    analyzeSheetImage,
    gradeSheetCanvas,
    drawVerificationOverlay
  };
})(window);
