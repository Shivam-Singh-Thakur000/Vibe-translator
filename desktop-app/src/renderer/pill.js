(function () {
  'use strict';

  const pill = document.getElementById('pill');
  const spinner = document.getElementById('spinner');
  const textEl = document.getElementById('pill-text');

  window.vtDesktop.onPillData((data) => {
    if (!data) return;
    pill.className = 'vt-toast';
    if (data.phase === 'loading') {
      spinner.hidden = false;
    } else if (data.phase === 'done') {
      spinner.hidden = true;
      pill.classList.add('is-done');
    } else {
      spinner.hidden = true;
      pill.classList.add('is-warn');
    }
    textEl.textContent = data.text || '';
  });
})();
