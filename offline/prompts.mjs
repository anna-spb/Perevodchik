// Промпт для Hy-MT3 по карточке модели (tencent/Hy-MT3-1.8B-GGUF): обычный, без глоссария.
export function hyPrompt(he) { return 'Translate the following text into Russian.\n\n' + he; }

// На случай, если модель вернёт пустой блок <think></think> — убираем.
export function cleanOut(s) { return String(s || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim(); }
