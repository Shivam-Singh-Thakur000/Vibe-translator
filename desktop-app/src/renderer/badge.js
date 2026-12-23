(function () {
  'use strict';

  const api = window.vtDesktop;
  const btn = document.getElementById('badge-btn');
  const vec1 = document.getElementById('vec-1');
  const vec2 = document.getElementById('vec-2');
  const spinner = document.getElementById('badge-spinner');

  let currentRole = 'read';

  function applyRole(role, loading = false, label = '') {
    currentRole = role === 'replace' ? 'replace' : 'read';
    btn.className = `vt-btn ${currentRole === 'replace' ? 'is-replace' : 'is-read'}${loading ? ' is-loading' : ''}`;
    if (currentRole === 'replace') {
      vec1.setAttribute('d', 'M14.2 12.6L19.8 5.8');
      vec2.setAttribute('d', 'M15.4 5.8H19.8V10.2');
      btn.title = label || 'Translate reply draft';
      btn.setAttribute('aria-label', label || 'Translate reply draft');
    } else {
      vec1.setAttribute('d', 'M17.2 5V13');
      vec2.setAttribute('d', 'M14.5 10.3L17.2 13L19.9 10.3');
      btn.title = label || 'Translate selection';
      btn.setAttribute('aria-label', label || 'Translate selection');
    }
    spinner.hidden = !loading;
  }

  btn.addEventListener('pointermove', (e) => {
    const rect = btn.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
    const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height) * 2 - 1));
    btn.style.setProperty('--vt-px', `${((nx + 1) * 50).toFixed(1)}%`);
    btn.style.setProperty('--vt-py', `${((ny + 1) * 50).toFixed(1)}%`);
    btn.style.setProperty('--vt-sheen', '1');
    btn.style.setProperty('--vt-tilt-x', `${(-ny * 5).toFixed(2)}deg`);
    btn.style.setProperty('--vt-tilt-y', `${(nx * 6).toFixed(2)}deg`);
  });

  btn.addEventListener('pointerleave', () => {
    btn.style.setProperty('--vt-sheen', '0');
    btn.style.setProperty('--vt-tilt-x', '0deg');
    btn.style.setProperty('--vt-tilt-y', '0deg');
  });

  btn.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });

  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    api.badgeClick(currentRole);
  });

  api.onBadgeData((data) => {
    if (!data) return;
    applyRole(data.role, Boolean(data.loading), data.label || '');
  });
})();
