/**
 * popup.js
 * منطق الواجهة المنبثقة (Popup UI) لإضافة "AR to EN (hamedo)".
 */

(function () {
  'use strict';

  const STORAGE_KEY_ENABLED = 'enabled';
  const STORAGE_KEY_AUTO_TYPE = 'autoTypeEnabled';
  const COMMAND_ID = 'flip-text';

  const appEl = document.getElementById('app');
  const enableToggle = document.getElementById('enableToggle');
  const autoTypeToggle = document.getElementById('autoTypeToggle');
  const statusText = document.getElementById('statusText');
  const modeButtons = Array.from(document.querySelectorAll('.mode-btn'));
  const inputText = document.getElementById('inputText');
  const outputText = document.getElementById('outputText');
  const charCount = document.getElementById('charCount');
  const directionBadge = document.getElementById('directionBadge');
  const directionLabel = document.getElementById('directionLabel');
  const pasteBtn = document.getElementById('pasteBtn');
  const clearBtn = document.getElementById('clearBtn');
  const swapBtn = document.getElementById('swapBtn');
  const copyBtn = document.getElementById('copyBtn');
  const copyBtnText = document.getElementById('copyBtnText');
  const shortcutBtn = document.getElementById('shortcutBtn');
  const shortcutKey = document.getElementById('shortcutKey');

  let currentMode = 'auto';
  let copyResetTimer = null;

  /**
   * تحديث مظهر حالة التفعيل / التعطيل داخل الواجهة.
   * @param {boolean} enabled
   */
  function renderEnabledState(enabled) {
    enableToggle.checked = enabled;
    appEl.classList.toggle('is-disabled', !enabled);
    statusText.textContent = enabled
      ? 'الإضافة مفعّلة وجاهزة'
      : 'الإضافة معطّلة مؤقتاً';
  }

  /**
   * تنفيذ التحويل الفوري وتحديث الناتج وشارة الاتجاه.
   */
  function updateConversion() {
    const raw = inputText.value;
    charCount.textContent = `${raw.length} حرف`;

    if (!raw) {
      outputText.value = '';
      copyBtn.disabled = true;
      directionBadge.classList.remove('active');
      directionLabel.textContent = 'في انتظار إدخال نص...';
      return;
    }

    const result = window.ArToEnConverter.convert(raw, currentMode);
    outputText.value = result.text;
    copyBtn.disabled = result.text.length === 0;

    directionBadge.classList.add('active');
    const dirText =
      result.direction === 'en-to-ar'
        ? 'إنجليزي ← عربي (EN → AR)'
        : 'عربي ← إنجليزي (AR → EN)';
    directionLabel.textContent =
      currentMode === 'auto' ? `كشف تلقائي: ${dirText}` : `تحويل يدوي: ${dirText}`;
  }

  /**
   * نسخ النتيجة إلى الحافظة مع إشعار بصري على الزر.
   */
  async function copyOutput() {
    const text = outputText.value;
    if (!text) return;

    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch (err) {
      try {
        outputText.select();
        ok = document.execCommand('copy');
      } catch (fallbackErr) {
        ok = false;
      }
    }

    if (ok) {
      copyBtn.classList.add('copied');
      copyBtnText.textContent = 'تم النسخ ✓';
      clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(() => {
        copyBtn.classList.remove('copied');
        copyBtnText.textContent = 'نسخ النتيجة';
      }, 1500);
    }
  }

  /**
   * لصق النص من الحافظة داخل مربع الإدخال.
   */
  async function pasteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        inputText.value = text;
        updateConversion();
        inputText.focus();
      }
    } catch (err) {
      // في حال رفض المتصفح إذن القراءة المباشرة نركّز على الحقل للصق اليدوي
      inputText.focus();
    }
  }

  /**
   * جلب اختصار لوحة المفاتيح الفعلي المسجل في المتصفح وعرضه.
   */
  function loadShortcutLabel() {
    if (!chrome.commands || typeof chrome.commands.getAll !== 'function') {
      return;
    }
    chrome.commands.getAll((commands) => {
      const cmd = commands.find((c) => c.name === COMMAND_ID);
      if (cmd && cmd.shortcut) {
        shortcutKey.textContent = cmd.shortcut;
      } else {
        shortcutKey.textContent = 'غير معيّن';
      }
    });
  }

  /**
   * فتح صفحة إدارة اختصارات الإضافات في Chrome أو Edge.
   */
  function openShortcutsPage() {
    const isEdge = /Edg\//.test(navigator.userAgent);
    const url = isEdge
      ? 'edge://extensions/shortcuts'
      : 'chrome://extensions/shortcuts';
    chrome.tabs.create({ url });
  }

  // تحميل حالة التفعيل المحفوظة
  chrome.storage.local.get(
    { [STORAGE_KEY_ENABLED]: true, [STORAGE_KEY_AUTO_TYPE]: true },
    (data) => {
      renderEnabledState(Boolean(data[STORAGE_KEY_ENABLED]));
      if (autoTypeToggle) {
        autoTypeToggle.checked = Boolean(data[STORAGE_KEY_AUTO_TYPE]);
      }
    }
  );

  // حفظ حالة التفعيل فور تغييرها
  enableToggle.addEventListener('change', () => {
    const nextEnabled = enableToggle.checked;
    chrome.storage.local.set({ [STORAGE_KEY_ENABLED]: nextEnabled });
    renderEnabledState(nextEnabled);
  });

  // حفظ حالة التصحيح التلقائي أثناء الكتابة
  if (autoTypeToggle) {
    autoTypeToggle.addEventListener('change', () => {
      chrome.storage.local.set({
        [STORAGE_KEY_AUTO_TYPE]: autoTypeToggle.checked
      });
    });
  }

  // تبديل وضع التحويل (تلقائي / EN→AR / AR→EN)
  modeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      currentMode = btn.dataset.mode || 'auto';
      modeButtons.forEach((b) => b.classList.toggle('active', b === btn));
      updateConversion();
      inputText.focus();
    });
  });

  // التحويل المباشر أثناء الكتابة أو اللصق
  inputText.addEventListener('input', updateConversion);

  // الأزرار المساعدة
  pasteBtn.addEventListener('click', pasteFromClipboard);
  clearBtn.addEventListener('click', () => {
    inputText.value = '';
    updateConversion();
    inputText.focus();
  });

  swapBtn.addEventListener('click', () => {
    if (!outputText.value) return;
    inputText.value = outputText.value;
    updateConversion();
    inputText.focus();
  });

  copyBtn.addEventListener('click', copyOutput);
  shortcutBtn.addEventListener('click', openShortcutsPage);

  // اختصار سريع داخل الواجهة: Ctrl/Cmd + Enter لنسخ النتيجة
  inputText.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && outputText.value) {
      e.preventDefault();
      copyOutput();
    }
  });

  loadShortcutLabel();
  inputText.focus();
})();
