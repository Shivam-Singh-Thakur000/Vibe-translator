(function (root) {
  'use strict';

  const VT = root.VT || (root.VT = {});

  VT.EXT_API = root.browser ?? root.chrome;

  VT.CONTEXT_MENU_ID = 'vt-translate-selection';

  VT.ACTIONS = {
    TRANSLATE_TEXT: 'TRANSLATE_TEXT',
    SHOW_SELECTION_TRANSLATION: 'SHOW_SELECTION_TRANSLATION',
    TRANSLATE_ACTIVE_DRAFT: 'TRANSLATE_ACTIVE_DRAFT',
    CHECK_AI_KEY_HEALTH: 'CHECK_AI_KEY_HEALTH',
    DESKTOP_HEARTBEAT: 'DESKTOP_HEARTBEAT'
  };

  VT.DESKTOP_BRIDGE_URL = 'http://127.0.0.1:47821/heartbeat';

  VT.DEFAULT_SETTINGS = {
    enabled: true,
    myLang: 'en',
    replyLang: 'es',
    displayMode: 'auto',
    formality: 'casual',
    tripleSpaceEnabled: false,
    aiProvider: 'none',
    aiMode: false,
    activeAiKeyId: ''
  };

  VT.LANGUAGES = [
    { code: 'en', name: 'English' },
    { code: 'hi', name: 'Hindi' },
    { code: 'hinglish', name: 'Hinglish (Roman Hindi)', shortName: 'Hinglish' },
    { code: 'es', name: 'Spanish' },
    { code: 'fr', name: 'French' },
    { code: 'de', name: 'German' },
    { code: 'pt', name: 'Portuguese' },
    { code: 'it', name: 'Italian' },
    { code: 'nl', name: 'Dutch' },
    { code: 'ru', name: 'Russian' },
    { code: 'uk', name: 'Ukrainian' },
    { code: 'pl', name: 'Polish' },
    { code: 'tr', name: 'Turkish' },
    { code: 'ar', name: 'Arabic' },
    { code: 'fa', name: 'Persian' },
    { code: 'bn', name: 'Bengali' },
    { code: 'ta', name: 'Tamil' },
    { code: 'te', name: 'Telugu' },
    { code: 'mr', name: 'Marathi' },
    { code: 'gu', name: 'Gujarati' },
    { code: 'pa', name: 'Punjabi' },
    { code: 'ur', name: 'Urdu' },
    { code: 'kn', name: 'Kannada' },
    { code: 'ml', name: 'Malayalam' },
    { code: 'zh-CN', name: 'Chinese (Simplified)' },
    { code: 'zh-TW', name: 'Chinese (Traditional)' },
    { code: 'ja', name: 'Japanese' },
    { code: 'ko', name: 'Korean' },
    { code: 'vi', name: 'Vietnamese' },
    { code: 'th', name: 'Thai' },
    { code: 'id', name: 'Indonesian' },
    { code: 'ms', name: 'Malay' },
    { code: 'tl', name: 'Filipino' }
  ];

  VT.FOOTER_TIPS = {
    en: [
      'Highlight text & click {read} to translate',
      'Highlight reply & click {replace} or {keys}'
    ],
    hinglish: [
      'Text select karke {read} par click karo',
      'Reply select karke {replace} ya {keys}'
    ],
    hi: [
      'टेक्स्ट चुनें और {read} पर क्लिक करें',
      'रिप्लाई चुनें और {replace} या {keys} दबाएं'
    ],
    es: [
      'Selecciona el texto y haz clic en {read}',
      'Selecciona tu respuesta y usa {replace} o {keys}'
    ],
    fr: [
      'Sélectionnez le texte puis cliquez sur {read}',
      'Sélectionnez la réponse et {replace} ou {keys}'
    ],
    de: [
      'Text markieren und auf {read} klicken',
      'Antwort markieren und {replace} oder {keys}'
    ],
    pt: [
      'Selecione o texto e clique em {read}',
      'Selecione a resposta e clique em {replace} ou {keys}'
    ],
    it: [
      'Seleziona il testo e clicca su {read}',
      'Seleziona la risposta e clicca {replace} o {keys}'
    ],
    nl: [
      'Selecteer tekst en klik op {read}',
      'Selecteer je antwoord en klik {replace} of {keys}'
    ],
    ru: [
      'Выделите текст и нажмите {read}',
      'Выделите ответ и нажмите {replace} или {keys}'
    ],
    uk: [
      'Виділіть текст і натисніть {read}',
      'Виділіть відповідь і {replace} або {keys}'
    ],
    pl: [
      'Zaznacz tekst i kliknij {read}',
      'Zaznacz odpowiedź i kliknij {replace} lub {keys}'
    ],
    tr: [
      'Metni seçip {read} simgesine tıklayın',
      'Yanıtı seçip {replace} ya da {keys} kullanın'
    ],
    ar: [
      'حدد النص ثم انقر على {read}',
      'حدد الرد وانقر {replace} أو {keys}'
    ],
    fa: [
      'متن را انتخاب کرده و روی {read} کلیک کنید',
      'پاسخ را انتخاب کرده و {replace} یا {keys} بزنید'
    ],
    bn: [
      'টেক্সট সিলেক্ট করে {read} এ ক্লিক করুন',
      'রিপ্লাই সিলেক্ট করে {replace} বা {keys} চাপুন'
    ],
    ta: [
      'உரையைத் தேர்ந்தெடுத்து {read} கிளிக் செய்க',
      'பதிலைத் தேர்ந்தெடுத்து {replace} அல்லது {keys}'
    ],
    te: [
      'టెక్స్ట్ ఎంచుకుని {read} పై క్ಲಿక్ చేయండి',
      'రిప్లై ఎంచుకుని {replace} లేదా {keys}'
    ],
    mr: [
      'मजकूर निवडून {read} वर क्लिक करा',
      'उत्तर निवडून {replace} किंवा {keys} दाबा'
    ],
    gu: [
      'લખાણ પસંદ કરી {read} પર ક્લિક કરો',
      'જવાબ પસંદ કરી {replace} અથવા {keys}'
    ],
    pa: [
      'ਟੈਕਸਟ ਚੁਣ ਕੇ {read} ਤੇ ਕਲਿੱਕ ਕਰੋ',
      'ਜਵਾਬ ਚੁਣ ਕੇ {replace} ਜਾਂ {keys} ਦਬਾਓ'
    ],
    ur: [
      'متن منتخب کر کے {read} پر کلک کریں',
      'جواب منتخب کر کے {replace} یا {keys} دبائیں'
    ],
    kn: [
      'ಪಠ್ಯ ಆರಿಸಿ {read} ಮೇಲೆ ಕ್ಲಿಕ್ ಮಾಡಿ',
      'ಉತ್ತರ ಆರಿಸಿ {replace} ಅಥವಾ {keys}'
    ],
    ml: [
      'ടെക്സ്റ്റ് തിരഞ്ഞെടുത്ത് {read} ക്ലിക്ക് ചെയ്യൂ',
      'മറുപടി തിരഞ്ഞെടുത്ത് {replace} അല്ലെങ്കിൽ {keys}'
    ],
    'zh-CN': [
      '选中文字后点击 {read} 即可翻译',
      '选中回复后点击 {replace} 或按 {keys}'
    ],
    'zh-TW': [
      '選取文字後點擊 {read} 即可翻譯',
      '選取回覆後點擊 {replace} 或按 {keys}'
    ],
    ja: [
      '文字を選択して {read} をクリック',
      '返信を選択して {replace} または {keys}'
    ],
    ko: [
      '텍스트 선택 후 {read} 클릭',
      '답장 선택 후 {replace} 또는 {keys}'
    ],
    vi: [
      'Chọn văn bản rồi nhấn {read} để dịch',
      'Chọn câu trả lời rồi nhấn {replace} hoặc {keys}'
    ],
    th: [
      'เลือกข้อความแล้วคลิก {read} เพื่อแปล',
      'เลือกคำตอบแล้วคลิก {replace} หรือ {keys}'
    ],
    id: [
      'Pilih teks lalu klik {read} untuk menerjemahkan',
      'Pilih balasan lalu klik {replace} atau {keys}'
    ],
    ms: [
      'Pilih teks dan klik {read} untuk terjemah',
      'Pilih balasan dan klik {replace} atau {keys}'
    ],
    tl: [
      'Piliin ang text at i-click ang {read}',
      'Piliin ang reply at i-click ang {replace} o {keys}'
    ]
  };

  VT.getFooterTips = function (code) {
    if (!code) return VT.FOOTER_TIPS.en;
    if (VT.FOOTER_TIPS[code]) return VT.FOOTER_TIPS[code];
    const norm = String(code).toLowerCase();
    const key = Object.keys(VT.FOOTER_TIPS).find((k) => k.toLowerCase() === norm);
    return key ? VT.FOOTER_TIPS[key] : VT.FOOTER_TIPS.en;
  };

  VT.ISO_LANGUAGE_NAMES = {
    en: 'English',
    hi: 'Hindi',
    hinglish: 'Hinglish',
    es: 'Spanish',
    fr: 'French',
    de: 'German',
    pt: 'Portuguese',
    it: 'Italian',
    nl: 'Dutch',
    ru: 'Russian',
    uk: 'Ukrainian',
    pl: 'Polish',
    tr: 'Turkish',
    ar: 'Arabic',
    fa: 'Persian',
    bn: 'Bengali',
    ta: 'Tamil',
    te: 'Telugu',
    mr: 'Marathi',
    gu: 'Gujarati',
    pa: 'Punjabi',
    ur: 'Urdu',
    kn: 'Kannada',
    ml: 'Malayalam',
    zh: 'Chinese',
    'zh-cn': 'Chinese',
    'zh-tw': 'Chinese',
    'zh-hans': 'Chinese',
    'zh-hant': 'Chinese',
    ja: 'Japanese',
    ko: 'Korean',
    vi: 'Vietnamese',
    th: 'Thai',
    id: 'Indonesian',
    ms: 'Malay',
    tl: 'Filipino',
    fil: 'Filipino',
    he: 'Hebrew',
    iw: 'Hebrew',
    sv: 'Swedish',
    no: 'Norwegian',
    nb: 'Norwegian',
    nn: 'Norwegian',
    da: 'Danish',
    fi: 'Finnish',
    el: 'Greek',
    cs: 'Czech',
    ro: 'Romanian',
    hu: 'Hungarian',
    bg: 'Bulgarian',
    hr: 'Croatian',
    sr: 'Serbian',
    sk: 'Slovak',
    sl: 'Slovenian',
    ca: 'Catalan',
    sw: 'Swahili'
  };

  const SCRIPT_LANGUAGE_PATTERNS = [
    [/[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/, 'ko'],
    [/[\u3040-\u309F\u30A0-\u30FF\u31F0-\u31FF]/, 'ja'],
    [/[\u0900-\u097F]/, 'hi'],
    [/[\u4E00-\u9FFF\u3400-\u4DBF]/, 'zh-CN'],
    [/[\u0600-\u06FF\u0750-\u077F]/, 'ar'],
    [/[\u0400-\u04FF]/, 'ru'],
    [/[\u0980-\u09FF]/, 'bn'],
    [/[\u0B80-\u0BFF]/, 'ta'],
    [/[\u0C00-\u0C7F]/, 'te'],
    [/[\u0A80-\u0AFF]/, 'gu'],
    [/[\u0A00-\u0A7F]/, 'pa'],
    [/[\u0C80-\u0CFF]/, 'kn'],
    [/[\u0D00-\u0D7F]/, 'ml'],
    [/[\u0E00-\u0E7F]/, 'th'],
    [/[\u0370-\u03FF]/, 'el'],
    [/[\u0590-\u05FF]/, 'he']
  ];

  VT.detectLanguageByScript = function (text) {
    const sample = String(text || '').trim();
    if (!sample) return '';
    for (const [pattern, code] of SCRIPT_LANGUAGE_PATTERNS) {
      if (pattern.test(sample)) return code;
    }
    return (/^[\x00-\x7F]+$/.test(sample) && /[A-Za-z]/.test(sample)) ? 'en' : '';
  };

  VT.getLanguageName = function (code) {
    if (!code || code === 'auto') return 'Auto';
    const norm = String(code).trim().toLowerCase();
    const match = VT.LANGUAGES.find((l) => l.code.toLowerCase() === norm);
    if (match) return match.shortName || match.name;
    const base = norm.split('-')[0];
    const baseMatch = VT.LANGUAGES.find((l) => l.code.toLowerCase() === base);
    if (baseMatch) return baseMatch.shortName || baseMatch.name;
    return VT.ISO_LANGUAGE_NAMES[norm] || VT.ISO_LANGUAGE_NAMES[base] || String(code).toUpperCase();
  };

  VT.resolveSourceLanguage = function (detectedLang, sourceText = '') {
    const raw = typeof detectedLang === 'string' ? detectedLang.trim() : '';
    const norm = raw.toLowerCase();
    if (raw && norm !== 'auto' && norm !== 'und') {
      const base = norm.split('-')[0];
      if (VT.ISO_LANGUAGE_NAMES[norm]) return VT.ISO_LANGUAGE_NAMES[norm];
      if (VT.ISO_LANGUAGE_NAMES[base]) return VT.ISO_LANGUAGE_NAMES[base];
      if (/^[a-zA-Z][a-zA-Z\s()-]{2,}$/.test(raw) && !/^[a-z]{2,3}(?:-[a-z]{2,4})?$/.test(norm)) {
        return raw.charAt(0).toUpperCase() + raw.slice(1);
      }
      return VT.getLanguageName(raw);
    }
    const scriptCode = VT.detectLanguageByScript(sourceText);
    return scriptCode ? VT.resolveSourceLanguage(scriptCode) : 'Auto';
  };
})(globalThis);
