// Промпты для Hy-MT3 по карточке модели (tencent/Hy-MT3-1.8B-GGUF) и глоссарий рабочих слов.
export const GLOSSARY = [
  ['deploy', 'деплой'], ['דיפלוי', 'деплой'],
  ['production', 'прод'], ['פרודקשן', 'прод'],
  ['release', 'релиз'], ['השחרור', 'релиз'], ['שחרור', 'релиз'], ['ריליס', 'релиз'],
  ['בדיקות עומס', 'нагрузочные тесты'], ['באג', 'баг'], ['ספרינט', 'спринт'],
];

// Только термины, которые есть во фразе: каждый лишний токен промпта — время на телефоне.
export function termsFor(he, glossary = GLOSSARY) {
  const seen = new Set(), out = [];
  for (const [src, dst] of glossary) if (he.includes(src) && !seen.has(src)) { seen.add(src); out.push([src, dst]); }
  return out;
}

export function hyPrompt(he, mode = 'plain') {
  if (mode === 'qwen') return 'Translate the following Hebrew text into Russian. Output only the Russian translation, nothing else. /no_think\n\n' + he;
  if (mode === 'plain') return 'Translate the following text into Russian.\n\n' + he;
  const tail = 'Translate the following text into Russian. Note that you should only output the translated result without any additional explanation:\n\n' + he;
  if (mode === 'glossary') {
    const t = termsFor(he);
    if (t.length) return 'Reference the following translations:\n' + t.map(([a, b]) => a + ' translates to ' + b).join('\n') + '\n\n' + tail;
  }
  return tail;
}

// Ограничение длины ответа по длине фразы: русский обычно 1–2 токена на слово.
export function maxTokensFor(he) { return Math.max(24, Math.min(128, Math.round(he.length * 1.4))); }

// Qwen3 даже с /no_think оставляет пустой блок <think></think> — убираем.
export function cleanOut(s) { return String(s || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim(); }
