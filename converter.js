/**
 * converter.js
 * وحدة مستقلة (Standalone Module) لتحويل النصوص بين تخطيطي لوحة المفاتيح:
 *   US QWERTY  <--->  Windows Arabic (101)
 *
 * تعمل في المتصفح (Popup / Content Script / Service Worker)
 * وكذلك في Node.js لتسهيل الاختبارات المحلية.
 */

(function (root) {
  'use strict';

  // منع إعادة التعريف عند الحقن المتكرر في نفس الصفحة
  if (root.ArToEnConverter) {
    return;
  }

  /**
   * خريطة التحويل من الإنجليزية (QWERTY) إلى العربية (Arabic 101)
   * تشمل الحروف الصغيرة والكبيرة (مع Shift)، الحروف المزدوجة (لا، لأ، لإ، لآ)،
   * التشكيل، وعلامات الترقيم.
   */
  const EN_TO_AR = Object.freeze({
    // صف الأرقام والرموز العلوي (مفتاح الذال)
    '`': 'ذ',
    '~': '\u0651', // شدة (ّ)

    // الصف الأول (الحروف العلوية - بدون Shift)
    'q': 'ض',
    'w': 'ص',
    'e': 'ث',
    'r': 'ق',
    't': 'ف',
    'y': 'غ',
    'u': 'ع',
    'i': 'ه',
    'o': 'خ',
    'p': 'ح',
    '[': 'ج',
    ']': 'د',

    // الصف الأول (مع Shift)
    'Q': '\u064E', // فتحة (َ)
    'W': '\u064B', // تنوين فتح (ً)
    'E': '\u064F', // ضمة (ُ)
    'R': '\u064C', // تنوين ضم (ٌ)
    'T': 'لإ',     // لام ألف همزة أسفل
    'Y': 'إ',      // ألف همزة أسفل
    'U': '\u2018', // علامة تنصيص مفردة مفتوحة (‘)
    'I': '÷',
    'O': '×',
    'P': '؛',      // فاصلة منقوطة عربية
    '{': '<',
    '}': '>',

    // الصف الأوسط (بدون Shift)
    'a': 'ش',
    's': 'س',
    'd': 'ي',
    'f': 'ب',
    'g': 'ل',
    'h': 'ا',
    'j': 'ت',
    'k': 'ن',
    'l': 'م',
    ';': 'ك',
    "'": 'ط',

    // الصف الأوسط (مع Shift)
    'A': '\u0650', // كسرة (ِ)
    'S': '\u064D', // تنوين كسر (ٍ)
    'D': ']',
    'F': '[',
    'G': 'لأ',     // لام ألف همزة أعلى
    'H': 'أ',      // ألف همزة أعلى
    'J': 'ـ',      // تطويل / كشيدة
    'K': '،',      // فاصلة عربية
    'L': '/',

    // الصف السفلي (بدون Shift)
    'z': 'ئ',
    'x': 'ء',
    'c': 'ؤ',
    'v': 'ر',
    'b': 'لا',     // لام ألف
    'n': 'ى',      // ألف مقصورة
    'm': 'ة',      // تاء مربوطة
    ',': 'و',
    '.': 'ز',
    '/': 'ظ',

    // الصف السفلي (مع Shift)
    'Z': '~',
    'X': '\u0652', // سكون (ْ)
    'C': '}',
    'V': '{',
    'B': 'لآ',     // لام ألف مد
    'N': 'آ',      // ألف مد
    'M': '\u2019', // علامة تنصيص مفردة مغلقة (’)
    '<': ',',
    '>': '.',
    '?': '؟'       // علامة استفهام عربية
  });

  /**
   * الحروف المزدوجة (Ligatures) في الاتجاه العكسي (العربية -> الإنجليزية).
   * يجب فحصها قبل الحروف المفردة حتى لا تتحول "لا" إلى "gh" بدلاً من "b".
   */
  const AR_LIGATURES_TO_EN = Object.freeze([
    ['لآ', 'B'],
    ['لأ', 'G'],
    ['لإ', 'T'],
    ['لا', 'b']
  ]);

  /**
   * خريطة التحويل من العربية (Arabic 101) إلى الإنجليزية (QWERTY)
   * معرفة بشكل مستقل لتجنب التعارضات في الرموز المشتركة مثل (~ ، / ، [ ، ] ، , ، .).
   */
  const AR_TO_EN = Object.freeze({
    // مفتاح الذال والشدة
    'ذ': '`',
    '\u0651': '~', // شدة

    // الصف الأول (بدون Shift)
    'ض': 'q',
    'ص': 'w',
    'ث': 'e',
    'ق': 'r',
    'ف': 't',
    'غ': 'y',
    'ع': 'u',
    'ه': 'i',
    'خ': 'o',
    'ح': 'p',
    'ج': '[',
    'د': ']',

    // الصف الأول (مع Shift)
    '\u064E': 'Q', // فتحة
    '\u064B': 'W', // تنوين فتح
    '\u064F': 'E', // ضمة
    '\u064C': 'R', // تنوين ضم
    'إ': 'Y',
    '\u2018': 'U', // ‘
    '÷': 'I',
    '×': 'O',
    '؛': 'P',
    '<': '{',
    '>': '}',

    // الصف الأوسط (بدون Shift)
    'ش': 'a',
    'س': 's',
    'ي': 'd',
    'ب': 'f',
    'ل': 'g',
    'ا': 'h',
    'ت': 'j',
    'ن': 'k',
    'م': 'l',
    'ك': ';',
    'ط': "'",

    // الصف الأوسط (مع Shift)
    '\u0650': 'A', // كسرة
    '\u064D': 'S', // تنوين كسر
    ']': 'D',
    '[': 'F',
    'أ': 'H',
    'ـ': 'J',
    '،': 'K',
    '/': 'L',

    // الصف السفلي (بدون Shift)
    'ئ': 'z',
    'ء': 'x',
    'ؤ': 'c',
    'ر': 'v',
    'ى': 'n',
    'ة': 'm',
    'و': ',',
    'ز': '.',
    'ظ': '/',

    // الصف السفلي (مع Shift)
    '~': 'Z',
    '\u0652': 'X', // سكون
    '}': 'C',
    '{': 'V',
    'آ': 'N',
    '\u2019': 'M', // ’
    ',': '<',
    '.': '>',
    '؟': '?'
  });

  // تعبيرات نمطية للكشف التلقائي عن لغة النص
  const RE_EN_LETTER = /[A-Za-z]/;
  const RE_AR_LETTER = /[\u0621-\u064A\u064B-\u0652]/;
  const RE_AR_PUNCT = /[\u060C\u061B\u061F\u0640÷×‘’]/;

  // كلمات إنجليزية قصيرة أو اختصارات شائعة بدون حروف علة لا يجب تحويلها تلقائياً
  const EN_SAFE_WORDS = new Set([
    'css', 'html', 'xml', 'json', 'sql', 'php', 'npm', 'npx', 'cmd', 'cli',
    'api', 'sdk', 'url', 'uri', 'pdf', 'png', 'jpg', 'svg', 'gif', 'mp3',
    'mp4', 'zip', 'rar', 'exe', 'dll', 'usb', 'cpu', 'gpu', 'ram', 'ssd',
    'hdd', 'rgb', 'hex', 'sms', 'otp', 'vpn', 'dns', 'http', 'https', 'www',
    'ftp', 'ssh', 'tls', 'ssl', 'gym', 'sky', 'fly', 'try', 'cry', 'dry',
    'fry', 'shy', 'why', 'spy', 'ply', 'sly', 'wry', 'nth', 'mrs', 'mr',
    'ms', 'dr', 'st', 'vs', 'etc', 'ctrl', 'alt', 'shift', 'tab', 'esc',
    'sync', 'myth', 'rhythm', 'crypt', 'lymph', 'glyph', 'hymn', 'lynx'
  ]);

  // مجموعات حروف غير مألوفة في الإنجليزية وتظهر كثيراً عند كتابة العربية بلوحة إنجليزية
  const RE_EN_IMPOSSIBLE_CLUSTERS = /(?:^hg|[;,\[\]\/].*[a-zA-Z]|[a-zA-Z].*[;,\[\]\/]|pfh|lvh|vpf|ghl|phg|fpe|godv|lk\[|]km|ugds|fv,|dt\b|wfbp)/;

  // علامات مؤكدة في النص العربي تدل على كتابة إنجليزية بالخطأ:
  // - ة في بداية أو وسط الكلمة متبوعة بحرف عربي
  // - ى في بداية الكلمة أو متبوعة بحرف عربي
  // - ؤ في بداية الكلمة أو متبوعة بحرف عربي في مواضع غير عربية
  // - تشكيل أو علامات Shift عربية (× ÷ ‘ ’) ملتصقة بحروف
  const RE_AR_IMPOSSIBLE = /(?:ة[\u0621-\u064A]|^ى[\u0621-\u064A]|ى[\u0621-\u064A]|^ؤ[\u0621-\u064A]|[\u064B-\u0652]{2,}|[×÷‘’؛،][\u0621-\u064A]|[\u0621-\u064A][×÷‘’])/;

  // ثنائيات حروف إنجليزية شائعة للتحقق من معقولية الكلمة المحوّلة من العربية
  const RE_EN_COMMON_BIGRAMS = /(?:th|he|in|er|an|re|on|at|en|nd|ti|es|or|te|of|ed|is|it|al|ar|st|to|nt|ng|se|ha|as|ou|io|le|ve|co|me|de|hi|ri|ro|ic|ne|ea|ra|ce|li|ch|ll|be|ma|si|om|ur|el|lo|oo|ee|yo|ou|go|wo|wa|wi|wh|pl|pr|tr|gr|br|fr|sh|ph|wh|qu|ck|ng)/;

  /**
   * فحص ذكي لكلمة واحدة لتحديد ما إذا كانت مكتوبة بلغة لوحة مفاتيح خاطئة
   * (يُستخدم للتصحيح التلقائي أثناء الكتابة والبحث دون إفساد الكلمات الصحيحة).
   * @param {string} word
   * @returns {'en-to-ar' | 'ar-to-en' | null}
   */
  function detectWrongLayoutWord(word) {
    if (!word || word.length < 3) return null;

    // تجاهل الروابط والبريد الإلكتروني والأرقام
    if (/^(?:https?:\/\/|www\.|localhost)/i.test(word) || /[@]/.test(word) || /^\d+$/.test(word)) {
      return null;
    }

    const hasEn = RE_EN_LETTER.test(word);
    const hasAr = RE_AR_LETTER.test(word) || RE_AR_PUNCT.test(word);

    // لا نحول الكلمات المختلطة عشوائياً إلا إذا كانت علامات ترقيم لوحة المفاتيح
    if (hasEn && !hasAr) {
      const lower = word.toLowerCase();
      if (EN_SAFE_WORDS.has(lower)) return null;

      // لا نحوّل كلمة إنجليزية عادية لمجرد أن بعدها علامة ترقيم (مثل Hello, أو test;)
      if (/^[a-z]+[,;.!?:]$/i.test(word)) return null;

      // تجاهل صيغ الاختصار الإنجليزية الصحيحة مثل don't, it's, I'm
      if (/^[a-z]+'(?:s|t|re|ve|ll|d|m)$/i.test(word)) return null;
      // تجاهل الامتدادات مثل file.txt أو gmail.com
      if (/^[a-z0-9-]+\.[a-z]{2,5}$/i.test(word)) return null;

      // 1. وجود رموز لوحة المفاتيح العربية وسط/جانب الحروف الإنجليزية (مثل ;dt أو lfv,; أو hglk[h)
      if (/[;,\[\]\/`]/.test(word) && /[a-zA-Z]{2,}/.test(word)) {
        return 'en-to-ar';
      }

      // 2. كلمة من حروف إنجليزية بدون أي حرف علة (a, e, i, o, u, y) بطول 3+
      if (/^[a-zA-Z]{3,}$/.test(word) && !/[aeiouy]/i.test(word)) {
        return 'en-to-ar';
      }

      // 3. أنماط عربية معروفة مكتوبة بالإنجليزية (مثل hg... أو lvpfh أو fpe أو hgodv)
      if (RE_EN_IMPOSSIBLE_CLUSTERS.test(lower)) {
        return 'en-to-ar';
      }

      return null;
    }

    if (hasAr && !hasEn) {
      // 1. أنماط مستحيلة في اللغة العربية وتنتج فقط عند كتابة الإنجليزية بالعربي
      if (RE_AR_IMPOSSIBLE.test(word)) {
        const candidateEn = arToEn(word);
        if (/[aeiouy]/i.test(candidateEn)) {
          return 'ar-to-en';
        }
      }

      // 2. فحص ما إذا كان التحويل للإنجليزية يعطي كلمة إنجليزية طبيعية جداً
      //    بينما الكلمة العربية تحتوي على حروف نادرة التتابع (مثل اثممخ -> hello، صخقمي -> world)
      if (word.length >= 4) {
        const candidateEn = arToEn(word);
        if (/^[a-zA-Z]{4,}$/.test(candidateEn)) {
          const enVowels = (candidateEn.match(/[aeiouy]/gi) || []).length;
          const vowelRatio = enVowels / candidateEn.length;
          // كلمات عربية عشوائية غالباً لا تحتوي حروف علة إنجليزية متوازنة وثنائيات إنجليزية شائعة
          if (
            vowelRatio >= 0.25 &&
            vowelRatio <= 0.65 &&
            RE_EN_COMMON_BIGRAMS.test(candidateEn.toLowerCase()) &&
            /[ثخضصغقفحجش]/.test(word)
          ) {
            // نتأكد أنها ليست كلمة عربية شائعة تبدأ بـ "ال" أو تحتوي حروفاً طبيعية واضحة
            if (!/^ال/.test(word) && !/(?:ية|ون|ين|ات)$/.test(word)) {
              return 'ar-to-en';
            }
          }
        }
      }
    }

    return null;
  }

  /**
   * اكتشاف اتجاه التحويل الأنسب بناءً على غالبية الحروف في النص.
   * @param {string} text النص المراد فحصه
   * @returns {'en-to-ar' | 'ar-to-en'}
   */
  function detectDirection(text) {
    if (!text) return 'en-to-ar';

    let enCount = 0;
    let arCount = 0;
    let arPunctCount = 0;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (RE_EN_LETTER.test(ch)) {
        enCount++;
      } else if (RE_AR_LETTER.test(ch)) {
        arCount++;
      } else if (RE_AR_PUNCT.test(ch)) {
        arPunctCount++;
      }
    }

    // إذا وُجدت حروف عربية أو إنجليزية نقارن عددها مباشرة
    if (arCount > enCount) return 'ar-to-en';
    if (enCount > arCount) return 'en-to-ar';

    // في حال تساوي الحروف أو اقتصار النص على رموز وعلامات ترقيم
    if (arPunctCount > 0 && enCount === 0) return 'ar-to-en';

    return 'en-to-ar';
  }

  /**
   * تحويل نص من الإنجليزية (QWERTY) إلى العربية (Arabic 101).
   * @param {string} text
   * @returns {string}
   */
  function enToAr(text) {
    let result = '';
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      result += Object.prototype.hasOwnProperty.call(EN_TO_AR, ch)
        ? EN_TO_AR[ch]
        : ch;
    }
    return result;
  }

  /**
   * تحويل نص من العربية (Arabic 101) إلى الإنجليزية (QWERTY).
   * يدعم الحروف المزدوجة (لا، لأ، لإ، لآ) عبر المطابقة الأطول أولاً.
   * @param {string} text
   * @returns {string}
   */
  function arToEn(text) {
    let result = '';
    const len = text.length;

    for (let i = 0; i < len; i++) {
      // فحص الحروف المزدوجة أولاً (طول حرفين)
      if (i + 1 < len) {
        const pair = text[i] + text[i + 1];
        let matched = false;
        for (let j = 0; j < AR_LIGATURES_TO_EN.length; j++) {
          if (pair === AR_LIGATURES_TO_EN[j][0]) {
            result += AR_LIGATURES_TO_EN[j][1];
            i++; // تخطي الحرف الثاني من الزوج
            matched = true;
            break;
          }
        }
        if (matched) continue;
      }

      const ch = text[i];
      result += Object.prototype.hasOwnProperty.call(AR_TO_EN, ch)
        ? AR_TO_EN[ch]
        : ch;
    }

    return result;
  }

  /**
   * الدالة الرئيسية لتحويل النص مع دعم الكشف التلقائي أو تحديد الاتجاه يدوياً.
   * @param {string} text النص المراد تحويله
   * @param {'auto' | 'en-to-ar' | 'ar-to-en'} [mode='auto'] وضع التحويل
   * @returns {{ text: string, direction: 'en-to-ar' | 'ar-to-en', changed: boolean }}
   */
  function convert(text, mode = 'auto') {
    if (typeof text !== 'string' || text.length === 0) {
      return { text: '', direction: 'en-to-ar', changed: false };
    }

    const direction =
      mode === 'en-to-ar' || mode === 'ar-to-en'
        ? mode
        : detectDirection(text);

    const converted = direction === 'en-to-ar' ? enToAr(text) : arToEn(text);

    return {
      text: converted,
      direction,
      changed: converted !== text
    };
  }

  // تصدير الوحدة للبيئة الحالية (Browser / Worker / Node.js)
  const api = {
    EN_TO_AR,
    AR_TO_EN,
    AR_LIGATURES_TO_EN,
    detectDirection,
    detectWrongLayoutWord,
    enToAr,
    arToEn,
    convert
  };

  root.ArToEnConverter = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
