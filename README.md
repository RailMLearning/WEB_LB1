# Лабораторная №7 — RAG по Telegram-чату «ВЯЗЬМА БАРАХОЛКА»

Модуль в `realtime/rag/` индексирует JSON-экспорт Telegram-чата в векторное хранилище **Qdrant** с локальными моделями **Ollama** (`bge-m3` для эмбеддингов и `qwen2.5:7b` для генерации ответов) и публикует прогресс фоновой очереди по WebSocket из ЛР №6. Страница `/rag` встроена во фронтенд Nuxt 4 из ЛР №5 и подтверждает каждый ответ цитатой, автором, датой, `ID`, кнопкой полного текста и диагностикой поиска.

- [Отчёт по лабораторной №7](LAB7_REPORT.md) — эволюция ЛР №1–6, схема RAG, статистика выгрузки, реальные запросы и разбор кейса.
- [Подготовка к защите ЛР №7](LAB7_DEFENSE.md) — сценарий демонстрации, ответы на 20 вопросов, топ-8 каверзных вопросов и шпаргалка.
- [Аудит и проверка ЛР №6](LAB6_REVIEW.md) — проверка требований ЛР №6 и внесённые исправления.

## Визуальный обзор

| Реестр студентов (ЛР №5–6) | Семантический поиск по барахолке (ЛР №7) | Поиск по фото (ЛР №7, `qwen2.5vl:3b`) | Live2D Нэко-VTuber (ЛР №7) |
| --- | --- | --- | --- |
| ![Реестр студентов](docs/screenshots/students-desktop.png) | ![RAG-поиск](docs/screenshots/lab7-rag.png) | ![Поиск по фото](docs/screenshots/lab7-visual-search.png) | ![Нэко-поиск](docs/screenshots/lab7-neko.png) |

Дополнительно в ЛР №7 добавлены:
- `/visual-search` — поиск товара по загруженному/вставленному фото (`POST /api/realtime/rag/search-by-image` через локальную VLM `qwen2.5vl:3b` → `bge-m3` → Qdrant → `qwen2.5:7b` с переключением стиля «Обычный» / «Нэко-тян»);
- `/neko` — интерактивный **Live2D Cubism 4 VTuber** (`pixi.js` + `pixi-live2d-display-lipsyncpatch`, модель `Mao` с физикой волос, отслеживанием взгляда за курсором, 8 эмоциями, реакциями на клик и 5-гласным Web Audio lip-sync) и русской аниме-озвучкой через локальный нейросетевой конвейер **Silero v4 (`baya`) → Hu Tao RVC v2** (`tools/anime-tts-server.py`, `POST /api/realtime/rag/tts`) при полном сохранении цитат, ID и сверки цен (`meta.verification`).

```bash
npm run setup
docker compose up --build -d
docker compose exec ollama ollama pull bge-m3
docker compose exec ollama ollama pull qwen2.5:7b
```

---

## Лабораторная №6 — Node.js и WebSocket

Java API и PostgreSQL хранят студентов, проверяют JWT и роли. Отдельный сервис на чистом
Node.js ведёт журнал действий, импортирует и экспортирует CSV и отправляет уведомления
администраторам через WebSocket. Nginx направляет запросы в Nuxt, Java или Node.js.

```bash
npm run setup
docker compose up --build -d
```

Откройте http://127.0.0.1:8080/ и войдите под администратором из локального `.env`. Пункт
«Журнал действий» открывает аудит, а «Импорт и экспорт CSV» — обмен данными. Чтобы увидеть
уведомление, откройте приложение в двух вкладках и измените студента в одной из них.
Журнал остаётся доступен после `docker compose restart realtime`.

Схема приложения, сценарии проверки, формат CSV и вопросы к защите описаны в
[отчёте по лабораторной №6](LAB6_REPORT.md). Для подготовки к защите есть
[подробный разбор кода и вопросов методички](LAB6_DEFENSE.md).

## Лабораторная №5 — Nuxt

Frontend системы учёта студентов общежития, перенесённый с Vue SPA на метафреймворк Nuxt 4. Вариант
Vue, поэтому метафреймворк Nuxt. Приложение обращается к Java API третьей лабораторной: Jakarta EE /
Hibernate, PostgreSQL, access- и refresh-токены. Бизнес-логика, авторизация и база данных остались
на Java. Сервер Nuxt отвечает только за интерфейс: рендерит страницы, проверяет доступ к маршрутам,
загружает данные и передаёт запросы браузера в API.

## Запуск в Docker

Нужны Docker с Linux-контейнерами и Docker Compose. Для создания конфигурации можно использовать
Node.js 22.22+, 24.15+ или 26:

```bash
npm run setup
docker compose -f compose.lab3.yaml up --build
```

`npm run setup` создаёт локальный `.env` со случайными секретами и не перезаписывает существующий.
Вместо скрипта можно скопировать `.env.example` в `.env` и заполнить значения самостоятельно. В
Windows также доступен `tools/setup-env.ps1`.

- Приложение: http://127.0.0.1:8080/
- Вход: http://127.0.0.1:8080/login
- Регистрация: http://127.0.0.1:8080/register
- Профиль: http://127.0.0.1:8080/profile
- Страница студента: http://127.0.0.1:8080/students/123456
- Swagger UI: http://127.0.0.1:8080/docs
- Проверка Java API: http://127.0.0.1:8000/api/health

Администратор создаётся из `ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` при первом запуске.
Учётные данные находятся только в локальном `.env`. Новый пользователь, зарегистрированный через
страницу, получает роль USER и доступ к просмотру.

`ADMIN_PASSWORD`: минимум 8 символов, максимум 72 байта UTF-8. `JWT_SECRET`: минимум 32 байта.
`DB_PASSWORD` обязателен. Порты на компьютере задаются `API_PORT` и `FRONTEND_PORT`.

```bash
docker compose -f compose.lab3.yaml up --build -d
docker compose -f compose.lab3.yaml ps
docker compose -f compose.lab3.yaml logs -f web frontend
docker compose -f compose.lab3.yaml down
```

`down` сохраняет PostgreSQL-том. Команда `down -v` удаляет данные. Flyway запускается после
готовности БД, Java после успешных миграций, сервер Nuxt после готовности API. Контейнер `frontend`
теперь содержит Node.js с собранным сервером Nuxt вместо Nginx: для серверного рендера нужен процесс,
который выполняет JavaScript. Адрес Java API внутри сети Compose задаёт переменная `NUXT_API_BASE`.

## Возможности

- Список, карточка студента, создание, редактирование и подтверждение удаления.
- Поиск, фильтры по всем восьми полям, сортировка по всем полям и серверная пагинация.
- Вход, регистрация, выход, профиль и восстановление сеанса после обновления страницы.
- Защищённые маршруты. USER читает записи, ADMIN также изменяет их.
- Автоматическое обновление JWT. Одновременные 401 используют один refresh-запрос.
- Проверка полей, понятные ошибки, загрузка, блокировка повторной отправки форм.
- Синхронизация списка между окнами, адаптация к мобильному экрану.

## Что добавил Nuxt

| Возможность                 | Как реализована                                                                 | Где смотреть                                           |
| --------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Серверный рендер (SSR)      | Список, карточка, форма и профиль приходят готовым HTML с данными               | `frontend/src/pages`, `stores/students.js`             |
| Файловая маршрутизация      | Адреса строятся по файлам, `/students/[isu]` с вложенными страницами            | `frontend/src/pages/students`                          |
| Макеты                      | Основной макет с навигацией и гостевой макет входа                              | `frontend/src/layouts`                                 |
| Middleware                  | Глобальная проверка сеанса и роли, редирект 302 ещё на сервере                  | `frontend/src/middleware/auth.global.js`               |
| Загрузка, ошибки, 404       | Индикатор перехода, состояния запросов, страница ошибок с HTTP-статусом         | `frontend/src/app.vue`, `error.vue`, `pages/students/[isu].vue` |
| Кеш данных                  | Карточки и страницы списка хранятся 30 секунд и сбрасываются после изменений    | `composables/useCachedData.js`, `stores/students.js`   |
| Серверный кеш               | Описание OpenAPI сервер Nuxt хранит час                                         | `frontend/server/routes/api/openapi.json.js`           |
| Гибридный рендер            | `/docs` рендерится только в браузере, остальные страницы на сервере             | `frontend/nuxt.config.ts`                              |
| Доступ к Java API           | Сервер Nuxt ходит в Java напрямую, браузер через прокси на том же origin        | `frontend/server/routes/api/[...path].js`              |

Поисковая строка работает через RxJS с задержкой `300 мс` и отменой предыдущего запроса через `AbortController`. Таблица синхронизируется между вкладками через `storage` и фоновый опрос раз в 5 секунд, который отключается для `ADMIN`, когда подключён WebSocket (`studentUpdates.js`).

## Сеанс

Access- и refresh-токены хранятся в cookie `studentAuth` с `SameSite=Lax`. Сервер Nuxt читает cookie
из запроса документа и рендерит страницу уже для вошедшего пользователя. В Java токен по-прежнему
уходит заголовком `Authorization: Bearer`, сама cookie для API ничего не значит. Если access истёк
к моменту загрузки страницы, сервер Nuxt обновляет пару токенов и возвращает новую cookie вместе с
HTML. Токены не попадают в HTML страницы и в состояние, которое передаётся браузеру.

Cookie доступна JavaScript, как раньше был доступен sessionStorage, потому что браузерный код сам
добавляет Bearer к запросам. Logout отзывает refresh; выданный access действует до своего
expiration. Для публикации за пределами локального компьютера нужен HTTPS, тогда cookie получает
флаг `Secure`.

## Структура frontend

```text
frontend/
  nuxt.config.ts        настройки Nuxt: модули, правила маршрутов, адреса API и realtime
  server/routes/        сервер Nuxt: прокси /api, /api/realtime, кеш OpenAPI, /health
  public/               статические ресурсы
  src/
    app.vue             корень приложения: макет, страница, индикатор загрузки
    error.vue           страница ошибок 404, 403 и остальных
    pages/              страницы: students, profile, audit, exchange, rag, login, register, docs
    layouts/            основной (с WebSocket-подключением) и гостевой макеты
    middleware/         проверка доступа, ролей и realtimeOnly перед маршрутом
    components/         формы, таблица, фильтры, диалог
    composables/        кеш ответов поверх useAsyncData
    stores/             Pinia: сеанс, список студентов, WebSocket/прогресс
    services/           API-клиент, поток RxJS, WebSocket-клиент, валидация
    utils/              проверка адреса возврата после входа
    styles.css          общие стили и мобильный интерфейс
```

Старые `static`, `templates`, `server.cjs` сохранены как реализация первых лабораторных и не входят
в сборку. Vue SPA четвёртой лабораторной на Vite и Nginx остался в истории git (коммит `88eb953`).
Сведения о Java API находятся в [README_LAB3.md](docs/archive/README_LAB3.md), [LAB3_REPORT.md](docs/archive/LAB3_REPORT.md) и OpenAPI.

## Разработка без сборки frontend-контейнера

```bash
npm ci
npm run setup
docker compose -f compose.lab3.yaml up --build -d db migrate web
npm run dev
```

Nuxt открывается на http://127.0.0.1:5173/ с серверным рендером и горячей заменой модулей. Адрес
Java API берётся из `DEV_API_TARGET` в локальном `.env` (по умолчанию http://127.0.0.1:8000).

Production-сборку можно запустить и без Docker:

```bash
npm run build
NUXT_API_BASE=http://127.0.0.1:8000 PORT=8080 npm start
```

В Docker первая стадия `Dockerfile.frontend` собирает приложение командой `nuxt build`, вторая
содержит только каталог `.output` и Node.js. Исходники и `node_modules` в рабочий образ не попадают.

## Проверки

```bash
npm test
npm run build
npm run test:ui
npm run test:ui:lab6
npm run eval:rag
npm run test:ui:lab7
node tools/check-student-sync.cjs
```

`npm test`: модульные и интеграционные тесты API-клиента, RxJS, валидации, `realtime/` (CSV, NDJSON-журнал, outbox) и `realtime/rag/` (очистка, чанкинг, очередь, RAG API).
`npm run test:ui:lab6` и `npm run test:ui:lab7`: браузерные сценарии для ЛР №6 (WS-аудит, CSV, роли) и ЛР №7 (WS-индексация, источники, диагностика поиска, роли, мобильный экран).
`npm run test:ui`: браузерный сценарий с настоящим API. Он проверяет серверный HTML, HTTP-статусы
302, 403 и 404, попадание в кеш, обновление токена на сервере и в браузере, CRUD, роли и мобильный
экран. В Windows используется установленный Edge, если не задан `BROWSER_PATH`. Для другого
компьютера можно установить Chromium:

```bash
npx playwright install chromium
```

Сценарий использует `LAB5_URL` (по умолчанию http://127.0.0.1:8080), создаёт свои записи студентов
и удаляет их после проверки. Тестовый USER остаётся в БД. Снимки экрана сохраняются в игнорируемой
папке `test-results`.

Для проверок Java API сохранены `npm run test:api` и Postman-коллекция
`api/lab3.postman_collection.json`. Прежний браузерный тест доступен как `npm run test:ui:lab3` и
рассчитан на старый Node-интерфейс.

## Материалы для защиты

- [LAB7_REPORT.md](LAB7_REPORT.md) и [LAB7_DEFENSE.md](LAB7_DEFENSE.md): отчёт и ответы на 20 вопросов ЛР №7.
- [LAB6_REPORT.md](LAB6_REPORT.md), [LAB6_DEFENSE.md](LAB6_DEFENSE.md), [LAB6_REVIEW.md](LAB6_REVIEW.md): материалы и аудит ЛР №6.
- [docs/assignments/](docs/assignments): методички ЛР №6 и ЛР №7.
- [docs/archive/](docs/archive): архив отчётов и материалов ЛР №2–5 (`LAB2_DEFENSE.md` — `LAB5_START_HERE.md`).
- [CHANGELOG.md](CHANGELOG.md): история изменений проекта.
