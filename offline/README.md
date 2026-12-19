# Проверка перевода без сети (offline-test.html)

Отдельная страница, основное приложение (index.html) не трогает. Открыть на телефоне:
https://anna-spb.github.io/Perevodchik/offline-test.html

Что делает: гоняет кандидатов на перевод иврит → русский прямо в Safari, на 10 фиксированных фразах
(отрицания, «не 10:30, а 11:15», рабочая лексика), показывает перевод рядом с эталоном и время.
Каждый шаг пишется в localStorage ДО начала. Если iOS сбросит вкладку по памяти, при следующем
открытии страница покажет, на каком шаге это случилось. «Отправить журнал» — через меню «Поделиться».

Кандидаты: Hy-MT3 из файла GGUF (wllama, WebGPU и процессор), M2M100 418M и NLLB-200 600M
(transformers.js, WASM, прямой he→ru без английского), Gemma 3 1B (WebGPU), замер памяти WASM.

Сторонний код в vendor/ (без изменений, из npm):
- transformers.js 4.3.2 (`@huggingface/transformers`, Apache-2.0) — грузится на телефоне с cdn.jsdelivr.net (dist/transformers.js), в репозиторий не положен: GitHub-проверка секретов приняла имя класса в нём за ключ Mistral
- onnxruntime-web 1.31.0-dev.20260914-8d85527a0 (MIT) — `ort-wasm-simd-threaded.asyncify.{mjs,wasm}`
- wllama 4.1.0 (`@wllama/wllama`, MIT) — `index.js`, `wllama.wasm`; `index-lab.js` — копия `index.js` с журналом размера памяти WASM и ограничением общей памяти потоков (правки помечены `[perevodchik lab]`); `index-read.js` — копия `index.js`, где воркер сам читает файл модели кусками по 4 МБ в один буфер (правка помечена `[perevodchik read]`, варианты B–D); compat-сборка из `@wllama/wllama-compat` 4.1.0 — `compat/wllama.wasm`

Модели качаются с huggingface.co на телефоне (в репозитории их нет):
Xenova/m2m100_418M (MIT), Xenova/nllb-200-distilled-600M (CC BY-NC 4.0, только личное некоммерческое),
onnx-community/gemma-3-1b-it-ONNX (Gemma Terms of Use). Hy-MT3 — файл владельца телефона (tencent/Hy-MT3-1.8B-GGUF).

Тест логики: `node tests/offline-lab.mjs` (нужен jsdom).
