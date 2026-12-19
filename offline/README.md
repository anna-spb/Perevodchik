# Проверка перевода без сети (offline-test.html)

Отдельная страница, основное приложение (index.html) не трогает. Открыть на телефоне:
https://anna-spb.github.io/Perevodchik/offline-test.html

Что делает: Hy-MT3 (файл GGUF с телефона, tencent/Hy-MT3-1.8B-GGUF Q4_K_M) переводит 10 фиксированных фраз
иврит → русский прямо в Safari, в один поток, и показывает перевод рядом с эталоном и время.
Каждый шаг пишется в localStorage ДО начала. Если iOS сбросит вкладку по памяти, при следующем
открытии страница покажет, на каком шаге это случилось. «Отправить журнал» — через меню «Поделиться».
«Удалить модель из памяти сайта» стирает копию модели .gguf, которую сохраняли прежние версии страницы,
и старые копии движков проверки в кэше.

Сторонний код в vendor/wllama-4.1.0 (wllama 4.1.0, `@wllama/wllama`, MIT):
- `wllama.wasm`, compat-сборка из `@wllama/wllama-compat` 4.1.0 — `compat/wllama.wasm` (без изменений);
- `index-read-2315.js` — копия `esm/index.js`, где при `LAB_READ.sync` файл модели читается синхронно
  в воркере движка (правки помечены `[perevodchik read]`). Файл ровно тот, что был в коммите 80f9b02
  (версия «19 дек, 23:15»), на котором запуск дошёл до конца 5 раз из 7.

Тест логики: `node tests/offline-lab.mjs` (нужен jsdom).

## Back-forward cache (с версии «20 дек, 01:10»)
- В журнале у каждого `pagehide` и `pageshow` записано `persisted`; у `pageshow` ещё тип перехода (`navigate`, `reload`, `back_forward`).
- `offline-nostore-sw.js` (scope — только `offline-test.html`) ставит `Cache-Control: no-store` на ответ самой страницы:
  WebKit не кладёт в back-forward cache HTTPS-страницу с таким заголовком (`Source/WebCore/history/BackForwardCache.cpp`, `canCacheLocalFrame`).
  Остальные запросы обрабатывает подключённый через `importScripts` `sw.js` приложения, без изменений. Действует со следующей загрузки после установки.
- По тому же файлу WebKit: при обновлении страницы (`FrameLoadType::Reload`) страница в back-forward cache не попадает никогда; обработчик `unload` кэшу не мешает.
- На `pagehide` модель выгружается: `exit()` wllama 4.1.0 вызывает `worker.terminate()` синхронно, до заморозки страницы.
