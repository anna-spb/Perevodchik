# Переводчик иврит → русский

Личное веб-приложение для iPhone: телефон слушает комнату и показывает разговор на иврите строками.

## Что делает

Иврит распознаёт сам телефон моделью ivrit.ai прямо в Safari, строкой по ходу речи. Звук и текст никуда не уходят. Перевода на русский в этой версии нет: он появится офлайн-переводчиком (опыты в `offline-test.html` и `offline/`, их ведёт отдельная работа).

## Из чего собрано распознавание

- Модель: [ivrit.ai Zipformer2 66M streaming Hebrew](https://huggingface.co/ivrit-ai/zipformer2-66m-streaming-he), лицензия CC BY 4.0, © ivrit.ai. Файлы `sherpa-onnx/*.int8.onnx` и `tokens.txt` (≈72 МБ) телефон скачивает с huggingface.co при первом запуске и хранит у себя; в репозитории их нет.
- Движок: [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) v1.13.7, Apache License 2.0 (текст лицензии: `vendor/sherpa-1.13.7/LICENSE-Apache-2.0.txt`). Файлы взяты из npm-пакета `sherpa-onnx@1.13.7`: `sherpa-onnx.wasm` (= `sherpa-onnx-wasm-nodejs.wasm`, без изменений) и `sherpa-onnx-asr.js` без изменений; `sherpa-onnx-wasm-web.js` — это `sherpa-onnx-wasm-nodejs.js`, изменённый скриптом `tools/patch_glue.py`, чтобы работать в браузерном Worker (файлы в памяти вместо файловой системы Node).
- Схема распознавания на телефоне (AudioWorklet 16 кГц → Worker с Zipformer) повторяет вариант, который ChatGPT-агент «Астра» проверил на iPhone.

## Тесты

`tests/` — проверки в Node: `worker-sim.mjs` запускает движок в эмуляции браузерного Worker (нужна любая потоковая модель sherpa-onnx), `worker-logic.mjs` — логика фраз и черновиков в Worker, `appsim-stream.mjs` — страница в jsdom с поддельными микрофоном и Worker.
