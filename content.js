/**
 * content.js
 * سكربت الصفحة المسؤول عن:
 * 1. اكتشاف العنصر النشط (input / textarea / contenteditable / نص عادي محدد).
 * 2. استبدال النص مباشرة مع الحفاظ على موضع المؤشر (Cursor) وتنسيق السطور
 *    والتوافق مع React / Vue / Lexical (واتساب ويب وفيسبوك) / Draft.js.
 * 3. نسخ النص المحول للحافظة تلقائياً إذا كان التحديد خارج حقل قابل للتعديل.
 * 4. عرض إشعار عائم خفيف (Toast) معزول بـ Shadow DOM حتى لا يتأثر بتصميم الموقع.
 */

(function () {
  'use strict';

  // منع تكرار التسجيل عند الحقن المتعدد في نفس الصفحة
  if (window.__arToEnHamedo) {
    return;
  }

  const TOAST_HOST_ID = 'ar-to-en-hamedo-toast-host';
  const FAB_HOST_ID = 'ar-to-en-hamedo-fab-host';
  let toastTimer = null;
  let fabTimer = null;

  // حالة التفعيل والتصحيح التلقائي أثناء الكتابة
  let extensionEnabled = true;
  let autoTypeEnabled = true;
  let isAutoReplacing = false;
  let autoTypeTimer = null;
  let lastAutoConvertedWord = '';

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get(
      { enabled: true, autoTypeEnabled: true },
      (data) => {
        extensionEnabled = Boolean(data.enabled);
        autoTypeEnabled = Boolean(data.autoTypeEnabled);
      }
    );

    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes.enabled) {
        extensionEnabled = Boolean(changes.enabled.newValue);
        if (!extensionEnabled) hideSelectionFab();
      }
      if (changes.autoTypeEnabled) {
        autoTypeEnabled = Boolean(changes.autoTypeEnabled.newValue);
      }
    });
  }

  // أنواع <input> التي لا تدعم selectionStart/selectionEnd أو لا يُناسبها التصحيح التلقائي
  const NON_TEXT_INPUT_TYPES = new Set([
    'button',
    'submit',
    'reset',
    'checkbox',
    'radio',
    'file',
    'image',
    'color',
    'range',
    'date',
    'datetime-local',
    'month',
    'time',
    'week',
    'hidden',
    'number',
    'password',
    'email',
    'url',
    'tel'
  ]);

  /**
   * التحقق مما إذا كان العنصر حقل إدخال نصي قابل للتعديل.
   * @param {Element | null} el
   * @returns {el is HTMLInputElement | HTMLTextAreaElement}
   */
  function isEditableTextInput(el) {
    if (!el || !el.isConnected) return false;
    if (el.tagName === 'TEXTAREA') {
      return !el.disabled && !el.readOnly;
    }
    if (el.tagName === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      return (
        !NON_TEXT_INPUT_TYPES.has(type) &&
        !el.disabled &&
        !el.readOnly &&
        typeof el.selectionStart === 'number' &&
        typeof el.selectionEnd === 'number'
      );
    }
    return false;
  }

  /**
   * إيجاد أقرب حاوية contenteditable قابلة للتعديل بدءاً من عقدة DOM معينة.
   * @param {Node | null} node
   * @returns {HTMLElement | null}
   */
  function getContentEditableRoot(node) {
    if (!node) return null;
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!el) return null;

    const editable = el.closest(
      '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]'
    );
    if (editable && editable.isContentEditable) {
      return editable;
    }
    return el.isContentEditable ? el : null;
  }

  /**
   * الحصول على وصف الاتجاه بالعربية للعرض داخل الإشعار.
   * @param {'en-to-ar' | 'ar-to-en'} direction
   */
  function formatDirectionLabel(direction) {
    return direction === 'en-to-ar' ? 'EN → AR' : 'AR → EN';
  }

  /**
   * نسخ النص إلى الحافظة مع بديل احتياطي آمن.
   * @param {string} text
   * @returns {Promise<boolean>}
   */
  async function copyToClipboard(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (err) {
      // المتابعة للطريقة البديلة
    }

    try {
      const active = document.activeElement;
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.setAttribute('readonly', '');
      helper.style.position = 'fixed';
      helper.style.top = '-9999px';
      helper.style.left = '-9999px';
      helper.style.opacity = '0';
      document.body.appendChild(helper);
      helper.select();
      const ok = document.execCommand('copy');
      helper.remove();
      if (active && typeof active.focus === 'function') {
        active.focus();
      }
      return ok;
    } catch (err) {
      return false;
    }
  }

  /**
   * عرض إشعار عائم بسيط داخل Shadow DOM لعزله عن أنماط الموقع.
   * @param {string} title
   * @param {string} [detail]
   * @param {'success' | 'info' | 'warn'} [variant='success']
   */
  function showToast(title, detail = '', variant = 'success') {
    if (!document.body) return;

    let host = document.getElementById(TOAST_HOST_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = TOAST_HOST_ID;
      host.style.cssText =
        'position:fixed;bottom:22px;left:50%;transform:translateX(-50%);z-index:2147483647;pointer-events:none;';
      host.attachShadow({ mode: 'open' });
      document.body.appendChild(host);
    }

    const accentMap = {
      success: '#10b981',
      info: '#6366f1',
      warn: '#f59e0b'
    };
    const accent = accentMap[variant] || accentMap.success;

    const shadow = host.shadowRoot;
    shadow.innerHTML = '';

    const style = document.createElement('style');
    style.textContent = `
      .toast {
        direction: rtl;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Tahoma, sans-serif;
        background: rgba(15, 23, 42, 0.94);
        color: #f8fafc;
        border: 1px solid rgba(148, 163, 184, 0.25);
        border-radius: 12px;
        padding: 9px 14px;
        box-shadow: 0 12px 30px rgba(0, 0, 0, 0.35);
        display: flex;
        align-items: center;
        gap: 9px;
        max-width: 340px;
        font-size: 13px;
        line-height: 1.4;
        backdrop-filter: blur(8px);
        animation: popIn 0.18s ease-out;
      }
      .dot {
        width: 8px;
        height: 8px;
        border-radius: 999px;
        background: ${accent};
        flex-shrink: 0;
        box-shadow: 0 0 10px ${accent};
      }
      .content {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
      }
      .title {
        font-weight: 600;
        white-space: nowrap;
      }
      .detail {
        color: #cbd5e1;
        font-size: 11.5px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 280px;
      }
      @keyframes popIn {
        from { opacity: 0; transform: translateY(8px) scale(0.96); }
        to   { opacity: 1; transform: translateY(0) scale(1); }
      }
      @keyframes fadeOut {
        from { opacity: 1; transform: translateY(0) scale(1); }
        to   { opacity: 0; transform: translateY(6px) scale(0.97); }
      }
      .toast.leaving {
        animation: fadeOut 0.2s ease-in forwards;
      }
    `;

    const toast = document.createElement('div');
    toast.className = 'toast';

    const dot = document.createElement('span');
    dot.className = 'dot';

    const content = document.createElement('div');
    content.className = 'content';

    const titleEl = document.createElement('span');
    titleEl.className = 'title';
    titleEl.textContent = title;
    content.appendChild(titleEl);

    if (detail) {
      const detailEl = document.createElement('span');
      detailEl.className = 'detail';
      detailEl.textContent = detail;
      content.appendChild(detailEl);
    }

    toast.appendChild(dot);
    toast.appendChild(content);
    shadow.appendChild(style);
    shadow.appendChild(toast);

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.add('leaving');
      setTimeout(() => {
        if (host && host.parentNode) {
          host.remove();
        }
      }, 220);
    }, 1850);
  }

  /**
   * تحديث قيمة عنصر <input> أو <textarea> بالطريقة المتوافقة مع React و Vue
   * عبر الـ prototype setter الأصلي وإطلاق أحداث input/change.
   * @param {HTMLInputElement | HTMLTextAreaElement} el
   * @param {string} nextValue
   * @param {string} insertedText
   */
  function setNativeInputValue(el, nextValue, insertedText) {
    const proto =
      el.tagName === 'TEXTAREA'
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');

    if (descriptor && typeof descriptor.set === 'function') {
      descriptor.set.call(el, nextValue);
    } else {
      el.value = nextValue;
    }

    el.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertReplacementText',
        data: insertedText
      })
    );
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /**
   * استبدال النص داخل <input> أو <textarea> مع الحفاظ على موضع المؤشر
   * وإمكانية التراجع بـ Ctrl+Z.
   * @param {HTMLInputElement | HTMLTextAreaElement} el
   * @param {'contextMenu' | 'shortcut'} trigger
   */
  function replaceInInput(el, trigger) {
    const converter = window.ArToEnConverter;
    const value = el.value;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const hasSelection = start !== end;

    if (!hasSelection && trigger !== 'shortcut') {
      return false;
    }

    // في حال الضغط على الاختصار دون تحديد نص، نحوّل محتوى الحقل كاملاً
    const targetStart = hasSelection ? start : 0;
    const targetEnd = hasSelection ? end : value.length;
    const original = value.slice(targetStart, targetEnd);

    if (!original) {
      showToast('لا يوجد نص للتحويل', '', 'warn');
      return true;
    }

    const result = converter.convert(original, 'auto');
    if (!result.changed) {
      showToast('النص لا يحتاج إلى تحويل', formatDirectionLabel(result.direction), 'warn');
      return true;
    }

    // حساب موضع المؤشر الجديد بدقة عند اختلاف الطول (مثلاً "لا" <-> "b")
    let nextCursor = targetStart + result.text.length;
    if (!hasSelection) {
      const beforeCursor = value.slice(0, start);
      const beforeConverted = converter.convert(beforeCursor, result.direction).text;
      nextCursor = beforeConverted.length;
    }

    // تحديد الجزء المستهدف ومحاولة الاستبدال بـ execCommand أولاً (يحافظ على Ctrl+Z)
    el.focus();
    el.setSelectionRange(targetStart, targetEnd);

    let replaced = false;
    try {
      const before = el.value;
      const ok = document.execCommand('insertText', false, result.text);
      if (ok && el.value !== before) {
        replaced = true;
      }
    } catch (err) {
      replaced = false;
    }

    // بديل احتياطي إن رفض المتصفح أو المحرر execCommand
    if (!replaced) {
      const nextValue =
        value.slice(0, targetStart) + result.text + value.slice(targetEnd);
      setNativeInputValue(el, nextValue, result.text);
    }

    // استعادة التحديد (ليسهل التبديل العكسي فوراً) أو موضع المؤشر الأصلي
    if (hasSelection) {
      el.setSelectionRange(targetStart, targetStart + result.text.length);
    } else {
      el.setSelectionRange(nextCursor, nextCursor);
    }

    showToast(
      `تم التصحيح (${formatDirectionLabel(result.direction)})`,
      previewText(result.text),
      'success'
    );
    return true;
  }

  /**
   * حساب عدد الأحرف قبل موضع المؤشر داخل حاوية contenteditable
   * (يستخدم عند التحويل الكامل دون تحديد).
   * @param {HTMLElement} root
   * @param {Range} currentRange
   */
  function getCharacterOffsetBefore(root, currentRange) {
    try {
      const pre = document.createRange();
      pre.selectNodeContents(root);
      pre.setEnd(currentRange.startContainer, currentRange.startOffset);
      return pre.toString();
    } catch (err) {
      return '';
    }
  }

  /**
   * وضع المؤشر عند إزاحة حرفية محددة داخل حاوية contenteditable.
   * @param {HTMLElement} root
   * @param {number} targetOffset
   */
  function restoreCaretByOffset(root, targetOffset) {
    const sel = window.getSelection();
    if (!sel) return;

    let remaining = Math.max(0, targetOffset);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    let node = walker.nextNode();

    while (node) {
      const len = node.nodeValue ? node.nodeValue.length : 0;
      if (remaining <= len) {
        const range = document.createRange();
        range.setStart(node, remaining);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        return;
      }
      remaining -= len;
      node = walker.nextNode();
    }

    // إذا تجاوزت الإزاحة النهاية، نضع المؤشر في آخر عنصر
    const endRange = document.createRange();
    endRange.selectNodeContents(root);
    endRange.collapse(false);
    sel.removeAllRanges();
    sel.addRange(endRange);
  }

  /**
   * إدراج نص داخل عنصر contenteditable مع الحفاظ على فواصل الأسطر
   * والتوافق الكامل مع محررات الويب الحديثة (WhatsApp Web / Facebook / Gmail).
   * @param {string} text
   */
  function insertTextPreservingLines(text) {
    const lines = text.split(/\r?\n/);
    if (lines.length === 1) {
      return document.execCommand('insertText', false, lines[0]);
    }

    let ok = true;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].length > 0) {
        ok = document.execCommand('insertText', false, lines[i]) && ok;
      } else if (i === 0) {
        // حذف التحديد الأصلي إن بدأ النص بسطر فارغ
        document.execCommand('delete', false, null);
      }
      if (i < lines.length - 1) {
        // insertLineBreak يحافظ على السطر الجديد بدون إنشاء فقرات إضافية مفرطة
        document.execCommand('insertLineBreak', false, null);
      }
    }
    return ok;
  }

  /**
   * استبدال النص داخل عنصر contenteditable.
   * @param {HTMLElement} editableEl
   * @param {Selection} sel
   * @param {'contextMenu' | 'shortcut'} trigger
   */
  function replaceInContentEditable(editableEl, sel, trigger) {
    const converter = window.ArToEnConverter;
    const hasSelection = !sel.isCollapsed && sel.rangeCount > 0;

    if (!hasSelection && trigger !== 'shortcut') {
      return false;
    }

    let original = '';
    let beforeCursorText = '';
    let savedRange = null;

    if (hasSelection) {
      savedRange = sel.getRangeAt(0).cloneRange();
      original = sel.toString();
    } else {
      // الضغط على الاختصار داخل محرر دون تحديد نص: نحوّل محتوى المحرر بالكامل
      if (sel.rangeCount > 0) {
        beforeCursorText = getCharacterOffsetBefore(editableEl, sel.getRangeAt(0));
      }
      savedRange = document.createRange();
      savedRange.selectNodeContents(editableEl);
      original = savedRange.toString();
    }

    if (!original || !original.trim()) {
      showToast('لا يوجد نص للتحويل', '', 'warn');
      return true;
    }

    const result = converter.convert(original, 'auto');
    if (!result.changed) {
      showToast('النص لا يحتاج إلى تحويل', formatDirectionLabel(result.direction), 'warn');
      return true;
    }

    // التركيز على المحرر واستعادة التحديد بدقة
    editableEl.focus();
    sel.removeAllRanges();
    sel.addRange(savedRange);

    let inserted = false;
    try {
      inserted = insertTextPreservingLines(result.text);
    } catch (err) {
      inserted = false;
    }

    // بديل احتياطي عبر لصق افتراضي (ClipboardEvent) أو تعديل النطاق المباشر
    if (!inserted) {
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', result.text);
        const pasteEvt = new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt
        });
        const handled = !editableEl.dispatchEvent(pasteEvt);
        if (handled) {
          inserted = true;
        }
      } catch (err) {
        inserted = false;
      }
    }

    if (!inserted) {
      // آخر حل للمحررات البسيطة فقط
      const range = sel.rangeCount > 0 ? sel.getRangeAt(0) : savedRange;
      range.deleteContents();
      const frag = document.createDocumentFragment();
      const lines = result.text.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (line) frag.appendChild(document.createTextNode(line));
        if (idx < lines.length - 1) frag.appendChild(document.createElement('br'));
      });
      range.insertNode(frag);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
      editableEl.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          inputType: 'insertReplacementText',
          data: result.text
        })
      );
    } else if (!hasSelection && beforeCursorText) {
      // إعادة موضع المؤشر بدقة عند التحويل الكامل دون تحديد
      const convertedBefore = converter.convert(beforeCursorText, result.direction).text;
      restoreCaretByOffset(editableEl, convertedBefore.length);
    }

    showToast(
      `تم التصحيح (${formatDirectionLabel(result.direction)})`,
      previewText(result.text),
      'success'
    );
    return true;
  }

  /**
   * اختصار النص المعروض في الإشعار ليبقى أنيقاً وواضحاً.
   * @param {string} text
   */
  function previewText(text) {
    const clean = text.replace(/\s+/g, ' ').trim();
    return clean.length > 44 ? `${clean.slice(0, 44)}…` : clean;
  }

  /**
   * معالجة النص المحدد خارج حقول الإدخال (نسخ النتيجة إلى الحافظة).
   * @param {string} text
   */
  async function handleReadOnlySelection(text) {
    const converter = window.ArToEnConverter;
    const result = converter.convert(text, 'auto');

    if (!result.changed) {
      showToast('النص لا يحتاج إلى تحويل', formatDirectionLabel(result.direction), 'warn');
      return;
    }

    const copied = await copyToClipboard(result.text);
    if (copied) {
      showToast(
        `تم التحويل والنسخ (${formatDirectionLabel(result.direction)})`,
        previewText(result.text),
        'info'
      );
    } else {
      showToast(
        `النص المحول (${formatDirectionLabel(result.direction)})`,
        previewText(result.text),
        'info'
      );
    }
  }

  /**
   * التنفيذ الرئيسي لعملية التحويل.
   * @param {'contextMenu' | 'shortcut'} trigger
   * @param {string} [fallbackSelection='']
   */
  function executeFlip(trigger, fallbackSelection = '') {
    if (!window.ArToEnConverter) {
      return;
    }

    const activeEl = document.activeElement;
    const sel = window.getSelection();

    // 1. حقول input و textarea
    if (isEditableTextInput(activeEl)) {
      replaceInInput(activeEl, trigger);
      return;
    }

    // 2. عناصر contenteditable (واتساب ويب، فيسبوك، جيميل، إلخ)
    const editableFromSel = sel && sel.rangeCount > 0
      ? getContentEditableRoot(sel.anchorNode)
      : null;
    const editableFromActive = getContentEditableRoot(activeEl);
    const editableEl = editableFromSel || editableFromActive;

    if (editableEl && sel) {
      replaceInContentEditable(editableEl, sel, trigger);
      return;
    }

    // 3. نص عادي محدد للقراءة فقط: تحويل ونسخ للحافظة
    const selectedText = (sel && sel.toString()) || fallbackSelection;
    if (selectedText && selectedText.trim()) {
      handleReadOnlySelection(selectedText);
      return;
    }

    // لا يوجد نص محدد ولا حقل إدخال نشط
    if (trigger === 'shortcut') {
      showToast('حدد نصاً أو ضع المؤشر داخل حقل إدخال', '', 'warn');
    }
  }

  /**
   * محاولة التصحيح التلقائي لآخر كلمة قبل المؤشر داخل <input> أو <textarea>.
   * @param {HTMLInputElement | HTMLTextAreaElement} el
   * @param {boolean} afterSpace هل تم الضغط على مسافة بعد الكلمة
   */
  function tryAutoFixInput(el, afterSpace) {
    const converter = window.ArToEnConverter;
    if (!converter || typeof converter.detectWrongLayoutWord !== 'function') return;
    if (typeof el.selectionStart !== 'number' || el.selectionStart !== el.selectionEnd) return;

    const caret = el.selectionStart;
    const before = el.value.slice(0, caret);

    // استخراج الكلمة الأخيرة (مع المسافة إن وُجدت)
    const match = afterSpace
      ? before.match(/(\S+)(\s)$/)
      : before.match(/(\S+)$/);
    if (!match) return;

    const word = match[1];
    const trailing = afterSpace ? match[2] : '';

    if (word === lastAutoConvertedWord) return;

    const dir = converter.detectWrongLayoutWord(word);
    if (!dir) return;

    const result = converter.convert(word, dir);
    if (!result.changed) return;

    const wordStart = caret - word.length - trailing.length;
    const wordEnd = caret - trailing.length;

    isAutoReplacing = true;
    try {
      lastAutoConvertedWord = result.text;
      el.setSelectionRange(wordStart, wordEnd);
      let ok = false;
      try {
        const prev = el.value;
        ok = document.execCommand('insertText', false, result.text) && el.value !== prev;
      } catch (err) {
        ok = false;
      }
      if (!ok) {
        const nextVal =
          el.value.slice(0, wordStart) + result.text + el.value.slice(wordEnd);
        setNativeInputValue(el, nextVal, result.text);
      }
      const nextCaret = wordStart + result.text.length + trailing.length;
      el.setSelectionRange(nextCaret, nextCaret);
    } finally {
      isAutoReplacing = false;
    }
  }

  /**
   * محاولة التصحيح التلقائي لآخر كلمة قبل المؤشر داخل عنصر contenteditable.
   * @param {HTMLElement} editableEl
   * @param {boolean} afterSpace
   */
  function tryAutoFixContentEditable(editableEl, afterSpace) {
    const converter = window.ArToEnConverter;
    if (!converter || typeof converter.detectWrongLayoutWord !== 'function') return;

    const sel = window.getSelection();
    if (!sel || !sel.isCollapsed || sel.rangeCount === 0) return;

    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE) return;

    const textBefore = (node.nodeValue || '').slice(0, range.startOffset);
    const match = afterSpace
      ? textBefore.match(/(\S+)(\s)$/)
      : textBefore.match(/(\S+)$/);
    if (!match) return;

    const word = match[1];
    const trailing = afterSpace ? match[2] : '';

    if (word === lastAutoConvertedWord) return;

    const dir = converter.detectWrongLayoutWord(word);
    if (!dir) return;

    const result = converter.convert(word, dir);
    if (!result.changed) return;

    const wordStart = range.startOffset - word.length - trailing.length;
    const wordEnd = range.startOffset - trailing.length;
    if (wordStart < 0) return;

    isAutoReplacing = true;
    try {
      lastAutoConvertedWord = result.text;
      const wordRange = document.createRange();
      wordRange.setStart(node, wordStart);
      wordRange.setEnd(node, wordEnd);
      sel.removeAllRanges();
      sel.addRange(wordRange);
      document.execCommand('insertText', false, result.text);

      // إعادة المؤشر لما بعد المسافة إن كانت موجودة
      if (trailing.length > 0 && sel.rangeCount > 0) {
        const cur = sel.getRangeAt(0);
        if (
          cur.startContainer.nodeType === Node.TEXT_NODE &&
          cur.startOffset + trailing.length <= (cur.startContainer.nodeValue || '').length
        ) {
          const afterRange = document.createRange();
          afterRange.setStart(cur.startContainer, cur.startOffset + trailing.length);
          afterRange.collapse(true);
          sel.removeAllRanges();
          sel.addRange(afterRange);
        }
      }
    } finally {
      isAutoReplacing = false;
    }
  }

  /**
   * مستمع الكتابة التلقائي: يصحح الكلمة فور الضغط على المسافة أو بعد توقف لحظي (700ms)
   * أثناء البحث أو الكتابة في أي موقع.
   */
  document.addEventListener(
    'input',
    (event) => {
      if (!extensionEnabled || !autoTypeEnabled || isAutoReplacing) return;
      if (event.isComposing) return;

      // تجاهل الحذف حتى لا نعيد تحويل كلمة تراجع المستخدم عنها
      if (
        event.inputType &&
        (event.inputType.startsWith('delete') || event.inputType === 'historyUndo')
      ) {
        clearTimeout(autoTypeTimer);
        lastAutoConvertedWord = '';
        return;
      }

      const target = event.target;
      const isInput = isEditableTextInput(target);
      const editableEl = !isInput ? getContentEditableRoot(target) : null;
      if (!isInput && !editableEl) return;

      clearTimeout(autoTypeTimer);

      // عند كتابة مسافة أو سطر جديد، نتحقق فوراً من الكلمة السابقة
      const typedSpace =
        event.data === ' ' ||
        event.data === '\u00A0' ||
        event.inputType === 'insertLineBreak' ||
        event.inputType === 'insertParagraph';

      if (typedSpace) {
        if (isInput) {
          tryAutoFixInput(target, true);
        } else {
          tryAutoFixContentEditable(editableEl, true);
        }
        return;
      }

      // عند البحث أو التوقف عن الكتابة للحظة، نصحح الكلمة الحالية تلقائياً
      autoTypeTimer = setTimeout(() => {
        if (!extensionEnabled || !autoTypeEnabled || isAutoReplacing) return;
        if (isInput && document.activeElement === target) {
          tryAutoFixInput(target, false);
        } else if (editableEl && editableEl.contains(document.activeElement)) {
          tryAutoFixContentEditable(editableEl, false);
        }
      }, 700);
    },
    true
  );

  /**
   * إخفاء الأيقونة العائمة لتحديد النص.
   */
  function hideSelectionFab() {
    clearTimeout(fabTimer);
    const host = document.getElementById(FAB_HOST_ID);
    if (host && host.parentNode) {
      host.remove();
    }
  }

  /**
   * إظهار أيقونة عائمة صغيرة بالقرب من النص المحدد لتحويله بنقرة واحدة.
   * @param {number} left
   * @param {number} top
   * @param {string} selectedText
   */
  function showSelectionFab(left, top, selectedText) {
    if (!document.body || !extensionEnabled) return;

    let host = document.getElementById(FAB_HOST_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = FAB_HOST_ID;
      host.style.cssText =
        'position:fixed;z-index:2147483646;pointer-events:auto;';
      host.attachShadow({ mode: 'open' });
      document.body.appendChild(host);
    }

    // ضبط الموقع ليبقى داخل حدود الشاشة دائماً
    const btnSize = 30;
    const clampedLeft = Math.min(
      Math.max(8, left),
      window.innerWidth - btnSize - 8
    );
    const clampedTop = Math.min(
      Math.max(8, top),
      window.innerHeight - btnSize - 8
    );

    host.style.left = `${clampedLeft}px`;
    host.style.top = `${clampedTop}px`;

    const shadow = host.shadowRoot;
    shadow.innerHTML = '';

    const style = document.createElement('style');
    style.textContent = `
      .fab {
        width: 30px;
        height: 30px;
        border: 1px solid rgba(255, 255, 255, 0.25);
        border-radius: 9px;
        background: linear-gradient(135deg, #6366f1, #14b8a6);
        color: #ffffff;
        display: grid;
        place-items: center;
        cursor: pointer;
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.35);
        padding: 0;
        transition: transform 0.14s ease, box-shadow 0.14s ease;
        animation: fabPop 0.14s ease-out;
      }
      .fab:hover {
        transform: scale(1.1);
        box-shadow: 0 8px 22px rgba(99, 102, 241, 0.45);
      }
      .fab:active {
        transform: scale(0.96);
      }
      @keyframes fabPop {
        from { opacity: 0; transform: scale(0.8); }
        to   { opacity: 1; transform: scale(1); }
      }
    `;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'fab';
    btn.title = 'شقلب النص المحدد (AR ↔ EN)';
    btn.setAttribute('aria-label', 'شقلب النص المحدد');
    btn.innerHTML =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 8h14l-4-4"/><path d="M19 16H5l4 4"/></svg>';

    // mousedown + preventDefault يحافظ على التحديد والتركيز داخل الحقل قبل التنفيذ
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideSelectionFab();
      executeFlip('contextMenu', selectedText);
    });

    shadow.appendChild(style);
    shadow.appendChild(btn);
  }

  /**
   * فحص التحديد الحالي وعرض الأيقونة العائمة في المكان المناسب.
   */
  function updateSelectionFab() {
    if (!extensionEnabled) {
      hideSelectionFab();
      return;
    }

    const activeEl = document.activeElement;

    // 1. تحديد داخل <input> أو <textarea>
    if (isEditableTextInput(activeEl)) {
      const start = activeEl.selectionStart;
      const end = activeEl.selectionEnd;
      if (typeof start === 'number' && typeof end === 'number' && end > start) {
        const selected = activeEl.value.slice(start, end);
        if (selected.trim().length > 0) {
          const rect = activeEl.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            showSelectionFab(rect.left + 4, rect.top - 36, selected);
            return;
          }
        }
      }
      hideSelectionFab();
      return;
    }

    // 2. تحديد داخل الصفحة أو عنصر contenteditable
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      hideSelectionFab();
      return;
    }

    const text = sel.toString();
    if (!text || !text.trim()) {
      hideSelectionFab();
      return;
    }

    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      hideSelectionFab();
      return;
    }

    const topPos = rect.top > 44 ? rect.top - 36 : rect.bottom + 8;
    showSelectionFab(rect.right - 15, topPos, text);
  }

  function scheduleSelectionFab() {
    clearTimeout(fabTimer);
    fabTimer = setTimeout(updateSelectionFab, 120);
  }

  document.addEventListener('mouseup', scheduleSelectionFab, true);
  document.addEventListener('keyup', (e) => {
    if (e.key === 'Escape') {
      hideSelectionFab();
      return;
    }
    if (e.shiftKey || e.key === 'a' || e.key === 'A') {
      scheduleSelectionFab();
    }
  }, true);
  document.addEventListener('mousedown', (e) => {
    const host = document.getElementById(FAB_HOST_ID);
    if (host && e.target !== host) {
      hideSelectionFab();
    }
  }, true);
  window.addEventListener('scroll', hideSelectionFab, { passive: true, capture: true });

  // تصدير واجهة التحكم لاستدعائها مباشرة من background.js
  window.__arToEnHamedo = {
    handleContextMenu(fallbackSelection) {
      executeFlip('contextMenu', fallbackSelection);
    },
    handleShortcut() {
      // في حال وجود إطارات متعددة (iframes)، يعمل الإطار الذي يمتلك التركيز فقط
      if (!document.hasFocus()) {
        return;
      }
      executeFlip('shortcut');
    }
  };
})();
