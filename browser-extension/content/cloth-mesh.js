(function (root) {
  'use strict';

  const VT = root.VT || (root.VT = {});
  const CLOTH_COLS = 12;
  const CLOTH_ROWS = 8;
  const MAX_DRAG_VX = 1400;
  const MAX_DRAG_VY = 1000;
  const MAX_LAG_X = 160;
  const MIN_STRETCH_Y = -28;
  const MAX_STRETCH_Y = 36;
  const MAX_RIPPLE_Z = 48;
  const SETTLE_SPRING_K = 34;
  const SETTLE_SPRING_C = 9.2;
  const SETTLE_SAFETY_SEC = 1.8;
  const SETTLE_LERP_SEC = 0.25;
  const SETTLE_MAX_ERROR_PX = 0.5;
  const SETTLE_MAX_SPEED_PX = 0.12;

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function projectPointToCanvasNdc(x, y, z, canvasRect) {
    const left = Number.isFinite(canvasRect?.left) ? canvasRect.left : 0;
    const top = Number.isFinite(canvasRect?.top) ? canvasRect.top : 0;
    const width = Math.max(1, Number(canvasRect?.width) || 1);
    const height = Math.max(1, Number(canvasRect?.height) || 1);
    const localX = x - left;
    const localY = y - top;
    if (!z) {
      return {
        ndcX: (localX / width) * 2 - 1,
        ndcY: 1 - (localY / height) * 2
      };
    }
    const cx = width * 0.5;
    const cy = height * 0.5;
    const fov = 960;
    const persp = fov / Math.max(180, fov - z);
    const px = cx + (localX - cx) * persp;
    const py = cy + (localY - cy) * persp;
    return {
      ndcX: (px / width) * 2 - 1,
      ndcY: 1 - (py / height) * 2
    };
  }

  function getCanvasRect(canvas) {
    const rect = typeof canvas?.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null;
    const width = rect && rect.width > 0 ? rect.width : Math.max(1, window.innerWidth || 900);
    const height = rect && rect.height > 0 ? rect.height : Math.max(1, window.innerHeight || 700);
    const left = rect && Number.isFinite(rect.left) ? rect.left : 0;
    const top = rect && Number.isFinite(rect.top) ? rect.top : 0;
    return { left, top, width, height };
  }

  class VerletClothMesh {
    constructor({ left = 0, top = 0, width = 280, height = 100, cols = CLOTH_COLS, rows = CLOTH_ROWS } = {}) {
      this.cols = cols;
      this.rows = rows;
      this.width = Math.max(40, width);
      this.height = Math.max(36, height);
      this.cellH = this.height / (rows - 1);
      this.minRowGap = this.cellH * 0.42;
      this.originLeft = left;
      this.originTop = top;
      this.topLeft = left;
      this.topTop = top;
      this.settleLeft = left;
      this.settleTop = top;
      this.isHeld = false;
      this.settleElapsed = 0;

      const count = cols * rows;
      this.vertices = new Array(count);
      const dx = this.width / (cols - 1);
      const dy = this.cellH;

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          const localX = c * dx;
          const localY = r * dy;
          const x = left + localX;
          const y = top + localY;
          this.vertices[idx] = {
            col: c,
            row: r,
            u: c / (cols - 1),
            v: r / (rows - 1),
            localX,
            localY,
            x,
            y,
            z: 0,
            oldX: x,
            oldY: y,
            oldZ: 0,
            pinWeight: 0
          };
        }
      }

      this.constraints = [];
      const addConstraint = (a, b, stiffness) => {
        const va = this.vertices[a];
        const vb = this.vertices[b];
        this.constraints.push({
          a,
          b,
          rest: Math.hypot(vb.localX - va.localX, vb.localY - va.localY),
          stiffness
        });
      };

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          if (c + 1 < cols) addConstraint(i, i + 1, 0.88);
          if (r + 1 < rows) addConstraint(i, i + cols, 0.88);
          if (c + 1 < cols && r + 1 < rows) {
            addConstraint(i, i + cols + 1, 0.05);
            addConstraint(i + 1, i + cols, 0.05);
          }
          if (c + 2 < cols) addConstraint(i, i + 2, 0.22);
          if (r + 2 < rows) addConstraint(i, i + cols * 2, 0.22);
        }
      }

      this.indices = new Uint16Array((cols - 1) * (rows - 1) * 6);
      let ptr = 0;
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const tl = r * cols + c;
          const tr = tl + 1;
          const bl = tl + cols;
          const br = bl + 1;
          this.indices[ptr++] = tl;
          this.indices[ptr++] = bl;
          this.indices[ptr++] = tr;
          this.indices[ptr++] = tr;
          this.indices[ptr++] = bl;
          this.indices[ptr++] = br;
        }
      }

      this.positions = new Float32Array(count * 3);
      this.normals = new Float32Array(count * 3);
      this.uvs = new Float32Array(count * 2);
      for (let i = 0; i < count; i++) {
        this.uvs[i * 2] = this.vertices[i].u;
        this.uvs[i * 2 + 1] = this.vertices[i].v;
      }
      this.syncBuffers();
    }

    pinTopEdge(left = this.originLeft, top = this.originTop, width = this.width) {
      this.isHeld = true;
      this.settleElapsed = 0;
      this.setTopEdgeRange(left, left + width, top);
      for (const v of this.vertices) {
        if (v.row === 0) {
          v.pinWeight = 1;
          v.x = left + v.localX;
          v.y = top;
          v.z = 0;
          v.oldX = v.x;
          v.oldY = v.y;
          v.oldZ = 0;
        } else {
          v.pinWeight = 0;
        }
      }
      this.syncBuffers();
    }

    setTopEdgeRange(left, right, top) {
      const nextWidth = Math.max(40, right - left);
      const dx = left - this.topLeft;
      const dy = top - this.topTop;
      this.width = nextWidth;
      this.topLeft = left;
      this.topTop = top;
      this.settleLeft = left;
      this.settleTop = top;

      for (let i = 0; i < this.vertices.length; i++) {
        const v = this.vertices[i];
        v.localX = v.u * nextWidth;
        if (v.row === 0) {
          v.x = left + v.localX;
          v.y = top;
          v.z = 0;
          v.oldX = v.x;
          v.oldY = v.y;
          v.oldZ = 0;
        } else if (dx !== 0 || dy !== 0) {
          const followX = 1 - 0.52 * v.v;
          const followY = 1 - 0.14 * v.v;
          v.x += dx * followX;
          v.oldX += dx * followX;
          v.y += dy * followY;
          v.oldY += dy * followY;
        }
      }
      this.enforceOrderAndBounds(left, top);
    }

    setTopEdgePosition(left, top) {
      this.setTopEdgeRange(left, left + this.width, top);
    }

    enforceOrderAndBounds(baseLeft, baseTop) {
      const { cols, rows, minRowGap, vertices } = this;
      for (let c = 0; c < cols; c++) {
        const topV = vertices[c];
        topV.x = baseLeft + topV.localX;
        topV.y = baseTop;
        topV.z = 0;
      }

      for (let r = 1; r < rows; r++) {
        const weight = r / (rows - 1);
        const maxLag = MAX_LAG_X * weight;
        const minDY = MIN_STRETCH_Y * weight;
        const maxDY = MAX_STRETCH_Y * weight;
        const maxZ = MAX_RIPPLE_Z * weight;

        for (let c = 0; c < cols; c++) {
          const v = vertices[r * cols + c];
          const above = vertices[(r - 1) * cols + c];
          const restX = baseLeft + v.localX;
          const restY = baseTop + v.localY;

          v.x = clamp(v.x, restX - maxLag, restX + maxLag);
          v.y = clamp(v.y, restY + minDY, restY + maxDY);
          const floorY = Math.max(baseTop + r * minRowGap, above.y + minRowGap);
          if (v.y < floorY) {
            v.y = floorY;
            if (v.oldY > v.y) v.oldY = v.y;
          }
          v.z = clamp(v.z, -maxZ, maxZ);
        }
      }
    }

    releaseGrab(dropLeft = this.topLeft, dropTop = this.topTop) {
      this.isHeld = false;
      this.settleElapsed = 0;
      this.topLeft = dropLeft;
      this.topTop = dropTop;
      this.settleLeft = dropLeft;
      this.settleTop = dropTop;
      this.enforceOrderAndBounds(dropLeft, dropTop);
    }

    step(dtSeconds, pointerVx = 0, pointerVy = 0, timeSec = 0) {
      const dt = clamp(Number.isFinite(dtSeconds) ? dtSeconds : 0.016, 0.004, 0.025);
      const dtSq = dt * dt;
      const safeVx = clamp(Number.isFinite(pointerVx) ? pointerVx : 0, -MAX_DRAG_VX, MAX_DRAG_VX);
      const safeVy = clamp(Number.isFinite(pointerVy) ? pointerVy : 0, -MAX_DRAG_VY, MAX_DRAG_VY);
      const speed = Math.hypot(safeVx, safeVy);

      if (this.isHeld) {
        const damping = 0.962;
        const zDamping = 0.92;
        const gravityY = 620;
        const dragStrength = clamp(speed / 720, 0, 1.5);

        for (let i = 0; i < this.vertices.length; i++) {
          const v = this.vertices[i];
          if (v.row === 0) continue;

          const velX = (v.x - v.oldX) * damping;
          const velY = (v.y - v.oldY) * damping;
          const velZ = (v.z - v.oldZ) * zDamping;
          v.oldX = v.x;
          v.oldY = v.y;
          v.oldZ = v.z;

          const weight = v.v;
          const wave = Math.sin(v.u * 6.6 + timeSec * 7.8) * Math.cos(weight * 4.2 - timeSec * 5.6);
          const edgeCurl = weight * (0.45 + Math.abs(v.u - 0.5) * 1.15);

          const forceX = (-safeVx * 0.42 * weight) + wave * dragStrength * 190 * edgeCurl;
          const forceY = gravityY * (0.35 + weight * 0.65) - safeVy * 0.24 * weight;
          const forceZ = (wave * (240 + dragStrength * 1280) + (safeVx * (v.u - 0.5) * 0.85)) * edgeCurl;

          v.x += velX + forceX * dtSq;
          v.y += velY + forceY * dtSq;
          v.z += velZ + forceZ * dtSq;
        }

        const iterations = 5;
        for (let iter = 0; iter < iterations; iter++) {
          this.enforceOrderAndBounds(this.topLeft, this.topTop);
          for (const c of this.constraints) {
            const va = this.vertices[c.a];
            const vb = this.vertices[c.b];
            const wa = 1 - va.pinWeight;
            const wb = 1 - vb.pinWeight;
            const wSum = wa + wb;
            if (wSum <= 0) continue;

            const dx = vb.x - va.x;
            const dy = vb.y - va.y;
            const dz = vb.z - va.z;
            const dist = Math.hypot(dx, dy, dz) || 0.0001;
            const diff = ((dist - c.rest) / dist) * c.stiffness;
            va.x += dx * diff * (wa / wSum);
            va.y += dy * diff * (wa / wSum);
            va.z += dz * diff * (wa / wSum);
            vb.x -= dx * diff * (wb / wSum);
            vb.y -= dy * diff * (wb / wSum);
            vb.z -= dz * diff * (wb / wSum);
          }
        }
        this.enforceOrderAndBounds(this.topLeft, this.topTop);
      } else {
        this.settleElapsed += dt;

        if (this.settleElapsed >= SETTLE_SAFETY_SEC) {
          const lerpAlpha = clamp((this.settleElapsed - SETTLE_SAFETY_SEC) / SETTLE_LERP_SEC, 0, 1);
          const smooth = lerpAlpha * lerpAlpha * (3 - 2 * lerpAlpha);
          for (const v of this.vertices) {
            const tx = this.settleLeft + v.localX;
            const ty = this.settleTop + v.localY;
            v.x += (tx - v.x) * Math.max(0.25, smooth);
            v.y += (ty - v.y) * Math.max(0.25, smooth);
            v.z *= 1 - Math.max(0.25, smooth);
            v.oldX = v.x;
            v.oldY = v.y;
            v.oldZ = v.z;
          }
          this.enforceOrderAndBounds(this.settleLeft, this.settleTop);
        } else {
          for (let i = 0; i < this.vertices.length; i++) {
            const v = this.vertices[i];
            if (v.row === 0) continue;

            const vx = (v.x - v.oldX) / dt;
            const vy = (v.y - v.oldY) / dt;
            const vz = (v.z - v.oldZ) / dt;

            const tx = this.settleLeft + v.localX;
            const ty = this.settleTop + v.localY;

            const ax = SETTLE_SPRING_K * (tx - v.x) - SETTLE_SPRING_C * vx;
            const ay = SETTLE_SPRING_K * (ty - v.y) - SETTLE_SPRING_C * vy;
            const az = SETTLE_SPRING_K * 1.15 * (0 - v.z) - SETTLE_SPRING_C * 1.05 * vz;

            const nextVx = vx + ax * dt;
            const nextVy = vy + ay * dt;
            const nextVz = vz + az * dt;

            v.x += nextVx * dt;
            v.y += nextVy * dt;
            v.z += nextVz * dt;

            v.oldX = v.x - nextVx * dt;
            v.oldY = v.y - nextVy * dt;
            v.oldZ = v.z - nextVz * dt;
          }

          for (let iter = 0; iter < 3; iter++) {
            this.enforceOrderAndBounds(this.settleLeft, this.settleTop);
            for (const c of this.constraints) {
              const va = this.vertices[c.a];
              const vb = this.vertices[c.b];
              const wa = 1 - va.pinWeight;
              const wb = 1 - vb.pinWeight;
              const wSum = wa + wb;
              if (wSum <= 0) continue;

              const dx = vb.x - va.x;
              const dy = vb.y - va.y;
              const dz = vb.z - va.z;
              const dist = Math.hypot(dx, dy, dz) || 0.0001;
              const diff = ((dist - c.rest) / dist) * c.stiffness * 0.35;
              va.x += dx * diff * (wa / wSum);
              va.y += dy * diff * (wa / wSum);
              va.z += dz * diff * (wa / wSum);
              vb.x -= dx * diff * (wb / wSum);
              vb.y -= dy * diff * (wb / wSum);
              vb.z -= dz * diff * (wb / wSum);
            }
          }
          this.enforceOrderAndBounds(this.settleLeft, this.settleTop);
        }
      }

      this.syncBuffers();
    }

    syncBuffers() {
      const { cols, rows, vertices, positions, normals } = this;
      for (let i = 0; i < vertices.length; i++) {
        const v = vertices[i];
        positions[i * 3] = v.x;
        positions[i * 3 + 1] = v.y;
        positions[i * 3 + 2] = v.z;
      }

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          const left = vertices[r * cols + Math.max(0, c - 1)];
          const right = vertices[r * cols + Math.min(cols - 1, c + 1)];
          const up = vertices[Math.max(0, r - 1) * cols + c];
          const down = vertices[Math.min(rows - 1, r + 1) * cols + c];

          const ax = right.x - left.x;
          const ay = right.y - left.y;
          const az = right.z - left.z;
          const bx = down.x - up.x;
          const by = down.y - up.y;
          const bz = down.z - up.z;

          let nx = ay * bz - az * by;
          let ny = az * bx - ax * bz;
          let nz = ax * by - ay * bx;
          if (nz < 0) {
            nx = -nx;
            ny = -ny;
            nz = -nz;
          }
          const len = Math.hypot(nx, ny, nz) || 1;
          normals[i * 3] = nx / len;
          normals[i * 3 + 1] = ny / len;
          normals[i * 3 + 2] = nz / len;
        }
      }
    }

    getSettleMetrics() {
      let maxXYError = 0;
      let maxZError = 0;
      let maxSpeed = 0;
      for (const v of this.vertices) {
        const xy = Math.hypot(v.x - (this.settleLeft + v.localX), v.y - (this.settleTop + v.localY));
        const z = Math.abs(v.z);
        const speed = Math.hypot(v.x - v.oldX, v.y - v.oldY, v.z - v.oldZ);
        if (xy > maxXYError) maxXYError = xy;
        if (z > maxZError) maxZError = z;
        if (speed > maxSpeed) maxSpeed = speed;
      }
      return { maxXYError, maxZError, maxSpeed };
    }

    isSettled() {
      if (this.isHeld) return false;
      if (this.settleElapsed >= SETTLE_SAFETY_SEC + SETTLE_LERP_SEC) return true;
      const { maxXYError, maxZError, maxSpeed } = this.getSettleMetrics();
      return (
        maxXYError < SETTLE_MAX_ERROR_PX &&
        maxZError < SETTLE_MAX_ERROR_PX &&
        maxSpeed < SETTLE_MAX_SPEED_PX
      );
    }
  }

  function isTransparentColor(value) {
    const str = String(value || '').trim().toLowerCase();
    if (!str || str === 'transparent' || str === 'none') return true;
    const rgba = /^rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*\)$/.exec(str);
    return Boolean(rgba && Number(rgba[1]) === 0);
  }

  function resolveVisibleColor(candidates, fallback) {
    for (const candidate of candidates || []) {
      if (!isTransparentColor(candidate)) return String(candidate).trim();
    }
    return fallback;
  }

  function resolveOpaqueSurfaceColor(candidates, fallback = '#111113') {
    const chosen = resolveVisibleColor(candidates, fallback);
    const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*[\d.]+)?\s*\)$/i.exec(chosen);
    return rgba ? `rgb(${rgba[1]}, ${rgba[2]}, ${rgba[3]})` : chosen;
  }

  function bottomRoundedBodyPath(ctx, x, y, w, h, rBL, rBR, close = true) {
    const bl = Math.min(rBL, w / 2, h / 2);
    const br = Math.min(rBR, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x, y);
    if (close) {
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w, y + h - br);
      ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
      ctx.lineTo(x + bl, y + h);
      ctx.arcTo(x, y + h, x, y + h - bl, bl);
      ctx.closePath();
    } else {
      ctx.lineTo(x, y + h - bl);
      ctx.arcTo(x, y + h, x + bl, y + h, bl);
      ctx.lineTo(x + w - br, y + h);
      ctx.arcTo(x + w, y + h, x + w, y + h - br, br);
      ctx.lineTo(x + w, y);
    }
  }

  function wrapLines(ctx, text, maxWidth) {
    const paragraphs = String(text || '').split(/\r?\n/);
    const lines = [];
    for (const para of paragraphs) {
      if (!para) {
        lines.push('');
        continue;
      }
      const words = para.split(/(\s+)/);
      let current = '';
      for (const word of words) {
        const next = current + word;
        if (current && ctx.measureText(next).width > maxWidth) {
          lines.push(current.trimEnd());
          current = word.trimStart();
        } else {
          current = next;
        }
      }
      if (current) lines.push(current);
    }
    return lines;
  }

  function rasterizeBodyToCanvas(state, bodyRect, dpr = 1, styleInfo = null) {
    const width = Math.max(120, Math.round(bodyRect?.width || 280));
    const height = Math.max(40, Math.round(bodyRect?.height || 80));
    const scale = clamp(Number(dpr) || 1, 1, 2);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    if (!ctx) return canvas;

    const fontStack = styleInfo?.fontFamily || '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const fontSize = styleInfo?.fontSize || '13.5px';
    const fontWeight = styleInfo?.fontWeight || '400';
    const lineHeight = Number(styleInfo?.lineHeight) || 20.5;
    const radiusBL = Number.isFinite(styleInfo?.radiusBL) ? styleInfo.radiusBL : 12;
    const radiusBR = Number.isFinite(styleInfo?.radiusBR) ? styleInfo.radiusBR : 12;
    const bgColor = resolveOpaqueSurfaceColor(
      [styleInfo?.bodyBackgroundColor, styleInfo?.backgroundColor, styleInfo?.headerBackgroundColor],
      '#111113'
    );
    const borderColor = resolveVisibleColor(
      [styleInfo?.bodyBorderColor, styleInfo?.borderColor, styleInfo?.headerBorderColor],
      'rgba(255, 255, 255, 0.09)'
    );
    const padLeft = Number.isFinite(styleInfo?.padLeft) ? styleInfo.padLeft : 15;
    const padRight = Number.isFinite(styleInfo?.padRight) ? styleInfo.padRight : 15;
    const textTop = Number.isFinite(styleInfo?.textOffsetTop) ? styleInfo.textOffsetTop : 10;

    ctx.save();
    ctx.scale(scale, scale);

    bottomRoundedBodyPath(ctx, 0, 0, width, height, radiusBL, radiusBR, true);
    ctx.fillStyle = bgColor;
    ctx.fill();
    bottomRoundedBodyPath(ctx, 0.5, 0, width - 1, height - 0.5, radiusBL, radiusBR, false);
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.save();
    bottomRoundedBodyPath(ctx, 1, 0, width - 2, height - 1, Math.max(0, radiusBL - 1), Math.max(0, radiusBR - 1));
    ctx.clip();

    const footerReserve = state?.status === 'ready' ? 24 : 0;
    const vibeReserve = (state?.status === 'ready' && state.vibe_note ? 32 : 12) + footerReserve;
    const bodyMaxHeight = Math.max(20, Number(styleInfo?.clientHeight) || (height - textTop - vibeReserve));
    ctx.font = `${fontWeight} ${fontSize} ${fontStack}`;
    if (styleInfo?.letterSpacing && styleInfo.letterSpacing !== 'normal' && 'letterSpacing' in ctx) {
      ctx.letterSpacing = styleInfo.letterSpacing;
    }
    ctx.textBaseline = 'top';
    ctx.fillStyle = state?.status === 'error'
      ? '#FB923C'
      : (styleInfo?.color || '#F4F4F5');

    const bodyText = state?.status === 'error'
      ? (state.error || 'Could not translate text')
      : (state?.status === 'loading' ? 'Translating\u2026' : (state?.translation || ''));

    const textBoxW = Math.max(60, (Number(styleInfo?.textWidth) || (width - padLeft - padRight)));
    const lines = Array.isArray(styleInfo?.wrappedLines) && styleInfo.wrappedLines.length
      ? styleInfo.wrappedLines
      : wrapLines(ctx, bodyText, textBoxW);
    const scrollTop = Math.max(0, Number(styleInfo?.scrollTop) || 0);
    let y = textTop - scrollTop;

    ctx.save();
    ctx.beginPath();
    ctx.rect(padLeft - 2, textTop, textBoxW + 4, bodyMaxHeight);
    ctx.clip();
    for (const line of lines) {
      if (y + lineHeight >= textTop && y <= textTop + bodyMaxHeight) {
        ctx.fillText(line, padLeft, y);
      }
      y += lineHeight;
    }
    ctx.restore();

    const scrollHeight = Number(styleInfo?.scrollHeight) || 0;
    const clientHeight = Number(styleInfo?.clientHeight) || 0;
    if (scrollHeight > clientHeight && clientHeight > 0) {
      const trackX = width - padRight - 5;
      const thumbRatio = clamp(clientHeight / scrollHeight, 0.15, 1);
      const thumbH = Math.max(14, bodyMaxHeight * thumbRatio);
      const maxScroll = Math.max(1, scrollHeight - clientHeight);
      const thumbY = textTop + (scrollTop / maxScroll) * (bodyMaxHeight - thumbH);
      ctx.fillStyle = 'rgba(244, 244, 245, 0.28)';
      ctx.fillRect(trackX, thumbY, 4, thumbH);
    }

    if (state?.status === 'ready' && state.vibe_note) {
      const vibeY = Number.isFinite(styleInfo?.vibeOffsetTop) ? styleInfo.vibeOffsetTop : (height - 48);
      ctx.fillStyle = 'rgba(244, 244, 245, 0.35)';
      ctx.fillRect(padLeft, vibeY + 2, 2, 14);
      ctx.font = `400 12px ${fontStack}`;
      ctx.fillStyle = '#A1A1AA';
      ctx.fillText(state.vibe_note, padLeft + 9, vibeY + 2, width - padLeft - padRight - 10);
    }

    const footerText = styleInfo?.footerText || (state?.status === 'ready' && root.VT?.resolveSourceLanguage
      ? `${root.VT.resolveSourceLanguage(state.detectedSourceLang || state.detectedLang, state.sourceText)} \u2192 ${root.VT.getLanguageName(state.targetLang)}`
      : '');
    if (state?.status === 'ready' && footerText) {
      const footerY = Number.isFinite(styleInfo?.footerOffsetTop) ? styleInfo.footerOffsetTop : (height - 24);
      const footerPadTop = Number.isFinite(styleInfo?.footerPadTop) ? styleInfo.footerPadTop : 7;
      ctx.fillStyle = resolveVisibleColor([styleInfo?.footerBorderColor], 'rgba(255, 255, 255, 0.06)');
      ctx.fillRect(padLeft, footerY, Math.max(40, width - padLeft - padRight), 1);
      ctx.font = `500 10.5px ${fontStack}`;
      ctx.fillStyle = resolveVisibleColor([styleInfo?.footerColor], 'rgba(161, 161, 170, 0.84)');
      ctx.fillText(footerText, padLeft, footerY + footerPadTop, Math.max(40, width - padLeft - padRight));
    }

    ctx.restore();
    ctx.restore();
    return canvas;
  }

  function createClothPool(shadowRoot) {
    const canvas = document.createElement('canvas');
    canvas.className = 'vt-cloth-overlay';
    canvas.style.display = 'none';
    const dpr = clamp(Number(root.devicePixelRatio) || 1, 1, 2);
    let lastRect = getCanvasRect(canvas);
    canvas.width = Math.round(lastRect.width * dpr);
    canvas.height = Math.round(lastRect.height * dpr);
    shadowRoot.appendChild(canvas);

    let activeSnapshot = null;
    let disposed = false;

    const syncCanvasBackingStore = () => {
      const rect = getCanvasRect(canvas);
      const nextPxW = Math.max(1, Math.round(rect.width * dpr));
      const nextPxH = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== nextPxW || canvas.height !== nextPxH) {
        canvas.width = nextPxW;
        canvas.height = nextPxH;
      }
      lastRect = rect;
      return rect;
    };

    const gl = typeof canvas.getContext === 'function'
      ? (canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true })
        || canvas.getContext('experimental-webgl', { alpha: true, premultipliedAlpha: true, antialias: true }))
      : null;

    if (gl) {
      const vsSource = `
        attribute vec3 a_pos;
        attribute vec3 a_normal;
        attribute vec2 a_uv;
        uniform vec4 u_canvasRect;
        varying vec2 v_uv;
        varying vec3 v_normal;
        void main() {
          vec2 local = a_pos.xy - u_canvasRect.xy;
          vec2 center = u_canvasRect.zw * 0.5;
          float fov = 960.0;
          float persp = a_pos.z == 0.0 ? 1.0 : (fov / max(180.0, fov - a_pos.z));
          vec2 projected = center + (local - center) * persp;
          float ndcX = (projected.x / u_canvasRect.z) * 2.0 - 1.0;
          float ndcY = 1.0 - (projected.y / u_canvasRect.w) * 2.0;
          gl_Position = vec4(ndcX, ndcY, clamp(-a_pos.z / 960.0, -0.9, 0.9), 1.0);
          v_uv = a_uv;
          v_normal = a_normal;
        }
      `;
      const fsSource = `
        precision mediump float;
        uniform sampler2D u_tex;
        varying vec2 v_uv;
        varying vec3 v_normal;
        void main() {
          vec4 texel = texture2D(u_tex, v_uv);
          vec3 N = normalize(v_normal);
          vec3 L = normalize(vec3(-0.34, -0.58, 0.74));
          vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
          float diff = max(dot(N, L), 0.0);
          float tilt = 1.0 - N.z;
          float foldShade = mix(0.74, 1.14, diff) - tilt * 0.18;
          float sheen = pow(max(dot(N, H), 0.0), 14.0) * 0.2 * (0.25 + tilt * 2.8);
          float shadeWeight = smoothstep(0.002, 0.05, tilt);
          vec3 lit = clamp(texel.rgb * mix(1.0, foldShade, shadeWeight) + vec3(sheen * shadeWeight) * texel.a, 0.0, 1.0);
          gl_FragColor = vec4(lit, texel.a);
        }
      `;

      const compile = (type, src) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, src);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          gl.deleteShader(shader);
          return null;
        }
        return shader;
      };

      const vs = compile(gl.VERTEX_SHADER, vsSource);
      const fs = compile(gl.FRAGMENT_SHADER, fsSource);
      if (vs && fs) {
        const program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);

        if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
          const posBuf = gl.createBuffer();
          const normBuf = gl.createBuffer();
          const uvBuf = gl.createBuffer();
          const idxBuf = gl.createBuffer();
          const tex = gl.createTexture();
          let indexCount = 0;

          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

          const aPos = gl.getAttribLocation(program, 'a_pos');
          const aNormal = gl.getAttribLocation(program, 'a_normal');
          const aUv = gl.getAttribLocation(program, 'a_uv');
          const uCanvasRect = gl.getUniformLocation(program, 'u_canvasRect');
          const uTex = gl.getUniformLocation(program, 'u_tex');

          return {
            mode: 'webgl',
            canvas,
            getLastCanvasRect: () => lastRect,
            beginDrag(mesh, snapshotCanvas) {
              if (disposed) return;
              canvas.style.opacity = '1';
              canvas.style.display = 'block';
              syncCanvasBackingStore();
              indexCount = mesh.indices.length;
              gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
              gl.bufferData(gl.ARRAY_BUFFER, mesh.uvs, gl.STATIC_DRAW);
              gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
              gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);

              gl.bindTexture(gl.TEXTURE_2D, tex);
              gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
              gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, snapshotCanvas);
            },
            render(mesh) {
              if (disposed) return;
              const rect = syncCanvasBackingStore();
              gl.viewport(0, 0, canvas.width, canvas.height);
              gl.clearColor(0, 0, 0, 0);
              gl.clear(gl.COLOR_BUFFER_BIT);
              gl.enable(gl.BLEND);
              gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

              gl.useProgram(program);
              gl.uniform4f(uCanvasRect, rect.left, rect.top, rect.width, rect.height);
              gl.activeTexture(gl.TEXTURE0);
              gl.bindTexture(gl.TEXTURE_2D, tex);
              gl.uniform1i(uTex, 0);

              gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
              gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.DYNAMIC_DRAW);
              gl.enableVertexAttribArray(aPos);
              gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);

              gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
              gl.bufferData(gl.ARRAY_BUFFER, mesh.normals, gl.DYNAMIC_DRAW);
              gl.enableVertexAttribArray(aNormal);
              gl.vertexAttribPointer(aNormal, 3, gl.FLOAT, false, 0, 0);

              gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
              gl.enableVertexAttribArray(aUv);
              gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);

              gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
              gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);
            },
            setOpacity(alpha) {
              if (!disposed) canvas.style.opacity = String(clamp(alpha, 0, 1));
            },
            endDrag() {
              if (disposed) return;
              gl.clearColor(0, 0, 0, 0);
              gl.clear(gl.COLOR_BUFFER_BIT);
              canvas.style.display = 'none';
              canvas.style.opacity = '1';
            },
            dispose() {
              if (disposed) return;
              disposed = true;
              gl.deleteBuffer(posBuf);
              gl.deleteBuffer(normBuf);
              gl.deleteBuffer(uvBuf);
              gl.deleteBuffer(idxBuf);
              gl.deleteTexture(tex);
              gl.deleteProgram(program);
              gl.deleteShader(vs);
              gl.deleteShader(fs);
              gl.getExtension('WEBGL_lose_context')?.loseContext();
              canvas.width = 0;
              canvas.height = 0;
              canvas.remove();
            }
          };
        }
        gl.deleteProgram(program);
      }
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
    }

    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;

    function drawTexturedTriangle(p0, p1, p2, texW, texH) {
      const u0 = p0.u * texW;
      const v0 = p0.v * texH;
      const u1 = p1.u * texW;
      const v1 = p1.v * texH;
      const u2 = p2.u * texW;
      const v2 = p2.v * texH;

      const denom = u0 * (v1 - v2) - v0 * (u1 - u2) + (u1 * v2 - u2 * v1);
      if (Math.abs(denom) < 0.001) return;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.closePath();
      ctx.clip();

      const a = (p0.x * (v1 - v2) - v0 * (p1.x - p2.x) + (p1.x * v2 - p2.x * v1)) / denom;
      const b = (p0.y * (v1 - v2) - v0 * (p1.y - p2.y) + (p1.y * v2 - p2.y * v1)) / denom;
      const c = (u0 * (p1.x - p2.x) - p0.x * (u1 - u2) + (u1 * p2.x - u2 * p1.x)) / denom;
      const d = (u0 * (p1.y - p2.y) - p0.y * (u1 - u2) + (u1 * p2.y - u2 * p1.y)) / denom;
      const e = (u0 * (v1 * p2.x - v2 * p1.x) - v0 * (u1 * p2.x - u2 * p1.x) + p0.x * (u1 * v2 - u2 * v1)) / denom;
      const f = (u0 * (v1 * p2.y - v2 * p1.y) - v0 * (u1 * p2.y - u2 * p1.y) + p0.y * (u1 * v2 - u2 * v1)) / denom;

      ctx.transform(a, b, c, d, e, f);
      ctx.drawImage(activeSnapshot, 0, 0);
      ctx.restore();
    }

    return {
      mode: '2d',
      canvas,
      getLastCanvasRect: () => lastRect,
      beginDrag(_mesh, snapshotCanvas) {
        if (disposed) return;
        canvas.style.opacity = '1';
        canvas.style.display = 'block';
        syncCanvasBackingStore();
        activeSnapshot = snapshotCanvas;
      },
      render(mesh) {
        if (disposed) return;
        const rect = syncCanvasBackingStore();
        if (!ctx || !activeSnapshot) return;
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, -rect.left * dpr, -rect.top * dpr);
        ctx.clearRect(rect.left, rect.top, rect.width, rect.height);
        const texW = activeSnapshot.width || mesh.width;
        const texH = activeSnapshot.height || mesh.height;
        const { cols, rows, vertices } = mesh;
        for (let r = 0; r < rows - 1; r++) {
          for (let c = 0; c < cols - 1; c++) {
            const tl = vertices[r * cols + c];
            const tr = vertices[r * cols + c + 1];
            const bl = vertices[(r + 1) * cols + c];
            const br = vertices[(r + 1) * cols + c + 1];
            drawTexturedTriangle(tl, bl, tr, texW, texH);
            drawTexturedTriangle(tr, bl, br, texW, texH);
          }
        }
        ctx.restore();
      },
      setOpacity(alpha) {
        if (!disposed) canvas.style.opacity = String(clamp(alpha, 0, 1));
      },
      endDrag() {
        if (disposed) return;
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, lastRect.width, lastRect.height);
        }
        activeSnapshot = null;
        canvas.style.display = 'none';
        canvas.style.opacity = '1';
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        activeSnapshot = null;
        canvas.width = 0;
        canvas.height = 0;
        canvas.remove();
      }
    };
  }

  VT.clothMesh = {
    CLOTH_COLS,
    CLOTH_ROWS,
    MAX_LAG_X,
    MIN_STRETCH_Y,
    MAX_STRETCH_Y,
    MAX_RIPPLE_Z,
    SETTLE_MAX_ERROR_PX,
    SETTLE_MAX_SPEED_PX,
    projectPointToCanvasNdc,
    resolveOpaqueSurfaceColor,
    VerletClothMesh,
    rasterizeBodyToCanvas,
    createClothPool
  };
})(globalThis);
