(function () {
  'use strict';

  const api = window.vtDesktop;
  const rectEl = document.getElementById('sel-rect');
  const dimsEl = document.getElementById('sel-dims');

  let dragging = false;
  let startX = 0;
  let startY = 0;

  function computeRect(x1, y1, x2, y2) {
    const x = Math.min(x1, x2);
    const y = Math.min(y1, y2);
    const width = Math.abs(x2 - x1);
    const height = Math.abs(y2 - y1);
    return { x, y, width, height };
  }

  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0) {
      api.ocrCancel();
      return;
    }
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    rectEl.hidden = false;
    rectEl.style.left = `${startX}px`;
    rectEl.style.top = `${startY}px`;
    rectEl.style.width = '0px';
    rectEl.style.height = '0px';
  });

  document.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const r = computeRect(startX, startY, e.clientX, e.clientY);
    rectEl.style.left = `${r.x}px`;
    rectEl.style.top = `${r.y}px`;
    rectEl.style.width = `${r.width}px`;
    rectEl.style.height = `${r.height}px`;
    dimsEl.textContent = `${Math.round(r.width)} × ${Math.round(r.height)}`;
  });

  document.addEventListener('mouseup', (e) => {
    if (!dragging) return;
    dragging = false;
    const r = computeRect(startX, startY, e.clientX, e.clientY);
    if (r.width < 8 || r.height < 8) {
      api.ocrCancel();
      return;
    }
    api.ocrSubmitRegion(r);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') api.ocrCancel();
  });
})();
