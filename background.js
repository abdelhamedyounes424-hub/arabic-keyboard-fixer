/**
 * background.js
 * Service Worker لإضافة "AR to EN (hamedo)" (Manifest V3)
 *
 * المسؤوليات:
 * 1. إنشاء وإدارة خيار قائمة الزر الأيمن "شقلب النص المحدد".
 * 2. الاستماع لاختصار لوحة المفاتيح (Alt+Q افتراضياً).
 * 3. إدارة حالة تفعيل/تعطيل الإضافة وتحديث شارة الأيقونة (Badge).
 * 4. حقن converter.js و content.js عند الطلب فقط (أقل صلاحيات وأقصى سرعة).
 */

'use strict';

importScripts('converter.js');

const MENU_ID = 'ar-to-en-hamedo-flip';
const COMMAND_ID = 'flip-text';
const STORAGE_KEY_ENABLED = 'enabled';
const STORAGE_KEY_AUTO_TYPE = 'autoTypeEnabled';

/**
 * قراءة حالة تفعيل الإضافة من التخزين المحلي.
 * القيمة الافتراضية: مفعّلة (true).
 */
async function isExtensionEnabled() {
  const data = await chrome.storage.local.get({ [STORAGE_KEY_ENABLED]: true });
  return Boolean(data[STORAGE_KEY_ENABLED]);
}

/**
 * تحديث مظهر شارة الأيقونة وحالة قائمة الزر الأيمن بناءً على التفعيل.
 * @param {boolean} enabled
 */
async function updateUIState(enabled) {
  try {
    if (enabled) {
      await chrome.action.setBadgeText({ text: '' });
    } else {
      await chrome.action.setBadgeText({ text: 'OFF' });
      await chrome.action.setBadgeBackgroundColor({ color: '#64748b' });
      if (typeof chrome.action.setBadgeTextColor === 'function') {
        await chrome.action.setBadgeTextColor({ color: '#ffffff' });
      }
    }
  } catch (err) {
    // تجاهل أي خطأ بسيط في تحديث الشارة بإصدارات أقدم
  }

  try {
    await chrome.contextMenus.update(MENU_ID, { enabled });
  } catch (err) {
    // قد لا تكون القائمة أُنشئت بعد
  }
}

/**
 * إنشاء/إعادة إنشاء عنصر قائمة الزر الأيمن.
 */
async function createContextMenu() {
  const enabled = await isExtensionEnabled();

  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create(
      {
        id: MENU_ID,
        title: 'شقلب النص المحدد',
        contexts: ['selection'],
        enabled
      },
      () => {
        // تجاهل خطأ التكرار إن وجد
        void chrome.runtime.lastError;
      }
    );
  });

  await updateUIState(enabled);
}

/**
 * التحقق مما إذا كان مسموحاً للمتصفح بحقن سكربت داخل هذا الرابط.
 * @param {string | undefined} url
 */
function canInjectUrl(url) {
  if (!url) return false;
  const restrictedPrefixes = [
    'chrome://',
    'edge://',
    'about:',
    'view-source:',
    'chrome-extension://',
    'extension://',
    'devtools://',
    'https://chrome.google.com/webstore',
    'https://chromewebstore.google.com',
    'https://microsoftedge.microsoft.com/addons'
  ];
  return !restrictedPrefixes.some((prefix) => url.startsWith(prefix));
}

/**
 * إظهار تنبيه مؤقت على شارة الأيقونة عند التعطيل أو عدم دعم الصفحة.
 * @param {string} text
 * @param {string} color
 * @param {boolean} restoreEnabledState
 */
async function flashBadge(text, color, restoreEnabledState = true) {
  try {
    await chrome.action.setBadgeText({ text });
    await chrome.action.setBadgeBackgroundColor({ color });
    if (typeof chrome.action.setBadgeTextColor === 'function') {
      await chrome.action.setBadgeTextColor({ color: '#ffffff' });
    }
    setTimeout(async () => {
      if (restoreEnabledState) {
        await updateUIState(await isExtensionEnabled());
      }
    }, 1200);
  } catch (err) {
    // تجاهل
  }
}

/**
 * حقن الملفات وتنفيذ عملية التحويل داخل التبويب المحدد.
 * @param {chrome.tabs.Tab} tab
 * @param {{ trigger: 'contextMenu' | 'shortcut', frameId?: number, selectionText?: string }} options
 */
async function runFlipInTab(tab, options) {
  const enabled = await isExtensionEnabled();
  if (!enabled) {
    await flashBadge('OFF', '#64748b', true);
    return;
  }

  if (!tab || typeof tab.id !== 'number' || !canInjectUrl(tab.url)) {
    await flashBadge('!', '#d97706', true);
    return;
  }

  const target =
    typeof options.frameId === 'number'
      ? { tabId: tab.id, frameIds: [options.frameId] }
      : { tabId: tab.id, allFrames: true };

  try {
    // حقن وحدة التحويل ثم سكربت الصفحة (كلاهما محمي ضد إعادة التهيئة)
    await chrome.scripting.executeScript({
      target,
      files: ['converter.js', 'content.js']
    });

    // استدعاء المعالج مباشرة لتجنب أي تأخير أو تضارب في الرسائل
    if (options.trigger === 'contextMenu') {
      await chrome.scripting.executeScript({
        target,
        func: (fallbackSelection) => {
          if (window.__arToEnHamedo) {
            window.__arToEnHamedo.handleContextMenu(fallbackSelection);
          }
        },
        args: [options.selectionText || '']
      });
    } else {
      await chrome.scripting.executeScript({
        target,
        func: () => {
          if (window.__arToEnHamedo) {
            window.__arToEnHamedo.handleShortcut();
          }
        }
      });
    }
  } catch (err) {
    console.warn('[AR to EN (hamedo)] تعذر تنفيذ التحويل في هذه الصفحة:', err);
    await flashBadge('!', '#ef4444', true);
  }
}

// التهيئة عند التثبيت أو التحديث
chrome.runtime.onInstalled.addListener(async () => {
  const current = await chrome.storage.local.get([
    STORAGE_KEY_ENABLED,
    STORAGE_KEY_AUTO_TYPE
  ]);
  const defaults = {};
  if (typeof current[STORAGE_KEY_ENABLED] !== 'boolean') {
    defaults[STORAGE_KEY_ENABLED] = true;
  }
  if (typeof current[STORAGE_KEY_AUTO_TYPE] !== 'boolean') {
    defaults[STORAGE_KEY_AUTO_TYPE] = true;
  }
  if (Object.keys(defaults).length > 0) {
    await chrome.storage.local.set(defaults);
  }
  await createContextMenu();
});

// مزامنة الحالة عند تشغيل المتصفح
chrome.runtime.onStartup.addListener(async () => {
  await updateUIState(await isExtensionEnabled());
});

// مراقبة تغيّر حالة التفعيل من الواجهة المنبثقة (Popup)
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes[STORAGE_KEY_ENABLED]) {
    updateUIState(Boolean(changes[STORAGE_KEY_ENABLED].newValue));
  }
});

// الضغط على عنصر قائمة الزر الأيمن
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab) return;
  runFlipInTab(tab, {
    trigger: 'contextMenu',
    frameId: info.frameId,
    selectionText: info.selectionText || ''
  });
});

// الضغط على اختصار لوحة المفاتيح
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== COMMAND_ID) return;

  const [activeTab] = await chrome.tabs.query({
    active: true,
    currentWindow: true
  });

  if (activeTab) {
    await runFlipInTab(activeTab, { trigger: 'shortcut' });
  }
});

/**
 * تهريب المحارف الخاصة في وصف اقتراحات شريط العناوين (Omnibox XML).
 * @param {string} str
 */
function escapeOmniboxXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// دعم شريط العناوين (Omnibox): اكتب "ar" ثم مسافة أو Tab
if (chrome.omnibox) {
  let lastOmniboxRaw = '';
  let lastOmniboxConverted = '';

  chrome.omnibox.setDefaultSuggestion({
    description: 'شقلب النص وابحث في جوجل: <match>%s</match>'
  });

  chrome.omnibox.onInputChanged.addListener((text, suggest) => {
    const trimmed = text.trim();
    if (!trimmed || !self.ArToEnConverter) {
      lastOmniboxRaw = '';
      lastOmniboxConverted = '';
      suggest([]);
      return;
    }

    const res = self.ArToEnConverter.convert(trimmed, 'auto');
    lastOmniboxRaw = trimmed;
    lastOmniboxConverted = res.text;

    const dirLabel = res.direction === 'en-to-ar' ? 'EN → AR' : 'AR → EN';
    const safeConverted = escapeOmniboxXml(res.text);

    chrome.omnibox.setDefaultSuggestion({
      description: `بحث جوجل عن: <match>${safeConverted}</match> <dim>(${dirLabel})</dim>`
    });

    suggest([
      {
        content: res.text,
        description: `النص المصحح: <match>${safeConverted}</match> <dim>(${dirLabel})</dim>`
      }
    ]);
  });

  chrome.omnibox.onInputEntered.addListener(async (text, disposition) => {
    const trimmed = text.trim();
    if (!trimmed) return;

    let finalQuery = trimmed;
    if (trimmed === lastOmniboxRaw && lastOmniboxConverted) {
      finalQuery = lastOmniboxConverted;
    } else if (trimmed !== lastOmniboxConverted && self.ArToEnConverter) {
      finalQuery = self.ArToEnConverter.convert(trimmed, 'auto').text;
    }

    const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(finalQuery)}`;

    if (disposition === 'newForegroundTab') {
      await chrome.tabs.create({ url: searchUrl });
    } else if (disposition === 'newBackgroundTab') {
      await chrome.tabs.create({ url: searchUrl, active: false });
    } else {
      const [activeTab] = await chrome.tabs.query({
        active: true,
        currentWindow: true
      });
      if (activeTab && typeof activeTab.id === 'number') {
        await chrome.tabs.update(activeTab.id, { url: searchUrl });
      } else {
        await chrome.tabs.create({ url: searchUrl });
      }
    }
  });
}
