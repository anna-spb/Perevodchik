// Промпт для Hy-MT3 по карточке модели (tencent/Hy-MT3-1.8B-GGUF): обычный, без глоссария.
export function hyPrompt(he) { return 'Translate the following text into Russian.\n\n' + he; }

// На случай, если модель вернёт пустой блок <think></think> — убираем.
export function cleanOut(s) { return String(s || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim(); }

// Предел длины ответа по длине строки иврита (символов × 1,4 токена, от 24 до 128): русский обычно 1–2 токена на слово,
// с запасом в 2–3 раза; режет только «досочинение» (21 дек: 2 слова иврита → 215 символов русского, 35 с).
export function maxTokensFor(he) { return Math.max(24, Math.min(128, Math.round(String(he).length * 1.4))); }
