# Лабораторная №5: что сделано, как и где

Начни с этого файла. Здесь описано, что изменилось в проекте в пятой лабораторной, как это запустить,
что проверить перед защитой и где лежат материалы. Дата: 24.11.2026.

## Коротко

Frontend из четвёртой лабораторной перенесён с Vue SPA на метафреймворк Nuxt 4.6. Вариант у нас Vue,
поэтому Nuxt. Перенос сделан на месте, в каталоге `frontend`. Компоненты, хранилища Pinia, поток
RxJS, валидация и стили остались теми же и лежат там же, где лежали. Java-бэкенд третьей
лабораторной не менялся совсем.

Все пункты задания закрыты: серверный рендер, маршрут `/students/[isu]`, middleware с редиректом
гостя, состояния загрузки и ошибок, страница 404, кеш с обновлением после изменений, Docker.
Прежняя функциональность (вход, регистрация, список, поиск, фильтры, сортировка, страницы, CRUD,
роли, профиль) работает как раньше.

Одна вещь осталась на тебе. На компьютере, где делалась работа, Docker не запустился, поэтому с
настоящими WildFly и PostgreSQL приложение не прогонялось. Всё проверено на локальной заглушке,
которая повторяет контракт Java API. Что именно нужно прогнать, написано в разделе "Перед защитой".

## Как запустить

После распаковки архива зависимостей в нём нет, их нужно поставить. Подойдёт Node.js 22.22+, 24.15+
или 26.

```bash
npm ci
npm run setup
docker compose up --build -d
docker compose ps
```

`npm run setup` создаёт `.env`, если его нет. В архиве лежит прежний `.env`, он остаётся как есть.
Адреса те же, что в четвёртой лабораторной:

- приложение: http://127.0.0.1:8080/
- страница студента: http://127.0.0.1:8080/students/123456
- Swagger UI: http://127.0.0.1:8080/docs
- Java API: http://127.0.0.1:8000/api/health

База данных сохраняется в прежнем томе, данные не пропадут. Контейнер `frontend` при первой сборке
пересоберётся целиком: раньше в нём был Nginx, теперь Node.js с сервером Nuxt.

После обновления придётся войти заново. Сеанс раньше хранился в sessionStorage, теперь в cookie.

Режим разработки без сборки frontend-контейнера:

```bash
docker compose up --build -d db migrate web
npm run dev
```

Nuxt откроется на http://127.0.0.1:5173/ и будет ходить в Java по адресу из `DEV_API_TARGET` в
`.env` (по умолчанию http://127.0.0.1:8000).

## Перед защитой

Нужно один раз прогнать всё на настоящем бэкенде:

```bash
docker compose up --build -d
npm run test:ui
node tools/check-student-sync.cjs
npm run test:api
```

`npm run test:ui` это браузерный сценарий `tools/check-lab5-ui.cjs`. Он берёт логин и пароль
администратора и `JWT_SECRET` из `.env`, сам создаёт и удаляет своих студентов и в конце печатает
`PASSED Nuxt browser checks`. В Windows он использует установленный Edge. Адрес приложения задаёт
переменная `LAB5_URL` (раньше была `LAB4_URL`).

Два места, которые проверялись только без Docker и могут потребовать правки:

1. Сборка образа `Dockerfile.frontend`. Команды `npm ci` и `nuxt build` на этом компьютере проходят,
   но внутри образа `node:24-alpine` они не запускались.
2. Метод QUERY через прокси. Сервер Nuxt передаёт его в Java из файла
   `frontend/server/routes/api/[...path].js`. С заглушкой это работает, с WildFly не проверялось.
   Сценарий `test:ui` включает фильтр по всем полям и упадёт на этом шаге, если что-то не так.

Если Docker недоступен, приложение можно показать на заглушке API. Она лежит в
`ONLY_FOR_AI/mock-api.mjs`, держит данные в памяти и слушает порт 8000. Логин и пароль
администратора заглушки записаны в начале этого файла.

```bash
node ONLY_FOR_AI/mock-api.mjs
npm run build
```

Затем запустить собранный сервер. В PowerShell:

```powershell
$env:NUXT_API_BASE="http://127.0.0.1:8000"; $env:PORT="8080"; npm start
```

В bash:

```bash
NUXT_API_BASE=http://127.0.0.1:8000 PORT=8080 npm start
```

## Что сделано по пунктам задания

| Требование                              | Как сделано                                                                 | Где смотреть                                         |
| --------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------- |
| Серверный рендер (SSR)                  | Список, карточка, форма, профиль, вход приходят готовым HTML с данными      | `frontend/src/pages`, `stores/students.js` (`load`)  |
| Динамический маршрут `/students/[id]`   | `pages/students/[isu].vue` с вложенными карточкой и редактированием         | `frontend/src/pages/students`                        |
| Middleware и редирект гостя             | Глобальная проверка сеанса и роли, гость получает 302 ещё на сервере        | `frontend/src/middleware/auth.global.js`             |
| Загрузка и ошибки                       | Индикатор перехода, `LoadingState`, сообщения с кнопкой повтора             | `app.vue`, `pages/students/[isu].vue`                |
| Страница 404                            | Страница ошибок с настоящим HTTP-статусом 404, для `/forbidden` статус 403  | `frontend/src/error.vue`, `pages/forbidden.vue`      |
| Кеш с обновлением после изменений       | Карточки и страницы списка живут 30 секунд, сбрасываются после CRUD         | `composables/useCachedData.js`, `stores/students.js` |
| Работа с Java-бэкендом                  | Сервер Nuxt ходит в Java напрямую, браузер через прокси `/api`              | `frontend/server/routes/api/[...path].js`            |
| Логика, авторизация и БД остаются в Java | Nuxt только пересылает токен и смотрит на ответ, сам ничего не проверяет   | `stores/auth.js`, `services/api.js`                  |
| Адаптивность                            | Прежний `styles.css`, проверено на экране 390×844                           | `frontend/src/styles.css`                            |
| Docker                                  | Двухэтапная сборка, в рабочем образе Node.js и каталог `.output`            | `Dockerfile.frontend`, `compose.lab3.yaml`           |

Сверх задания: страница `/docs` рендерится только в браузере (гибридный рендер), сервер Nuxt час
хранит описание OpenAPI, код Swagger UI и описание API загружаются одновременно.

## Как это работает

Первый запрос страницы обрабатывает сервер Nuxt. Он читает cookie `studentAuth`, запрашивает у Java
профиль (`/api/auth/me`), и middleware решает, показывать страницу или вернуть редирект. Затем
страница запрашивает свои данные у Java, сервер рендерит HTML и вкладывает в него состояние Pinia.
Браузер показывает готовую страницу, Vue подключается к ней и повторных запросов не делает.

Дальше приложение работает в браузере, как в четвёртой лабораторной. Запросы идут на `/api` того же
адреса, сервер Nuxt передаёт их в Java. Раньше это делал Nginx.

Сеанс переехал из sessionStorage в cookie, потому что сервер при рендере видит только HTTP-запрос
документа, а sessionStorage ему недоступен. В Java токен по-прежнему уходит заголовком
`Authorization: Bearer`. Если access истёк к моменту загрузки страницы, сервер Nuxt сам выполняет
refresh и возвращает новую cookie вместе с HTML. В HTML страницы токены не попадают.

Кеш устроен так. Карточка студента хранится 30 секунд под ключом `student:<ИСУ>`: повторное открытие
и переход на редактирование не обращаются к API. Страницы списка хранятся 30 секунд по условиям
запроса, до 20 штук: возврат на уже просмотренную страницу тоже без запроса. Создание, изменение и
удаление сбрасывают оба кеша. Соседние окна узнают об изменении через событие `storage`, а видимая
таблица раз в 5 секунд сверяется с сервером, как и раньше.

## Что изменилось в файлах

Перенесено с сохранением истории git (`git mv`):

| Было                                      | Стало                                              |
| ----------------------------------------- | -------------------------------------------------- |
| `frontend/src/App.vue`                    | `frontend/src/layouts/default.vue` и новый `app.vue` |
| `frontend/src/views/StudentsView.vue`     | `frontend/src/pages/students/index.vue`            |
| `frontend/src/views/StudentDetailsView.vue` | `frontend/src/pages/students/[isu]/index.vue`    |
| `frontend/src/views/StudentEditView.vue`  | `frontend/src/components/StudentEditor.vue`        |
| `frontend/src/views/AuthView.vue`         | `frontend/src/components/AuthPage.vue`             |
| `frontend/src/views/ProfileView.vue`      | `frontend/src/pages/profile.vue`                   |
| `frontend/src/views/DocsView.vue`         | `frontend/src/pages/docs.vue`                      |
| `frontend/src/views/NotFoundView.vue`     | `frontend/src/components/StatusPage.vue`           |
| `frontend/src/router.js`                  | `frontend/src/utils/safeRedirect.js` (осталась только эта функция) |
| `tools/check-lab4-ui.cjs`                 | `tools/check-lab5-ui.cjs`                          |

Новые файлы:

- `frontend/nuxt.config.ts`: настройки Nuxt, правила маршрутов, адрес API.
- `frontend/src/app.vue`, `error.vue`, `layouts/guest.vue`.
- `frontend/src/middleware/auth.global.js`: то, что раньше делал `router.beforeEach`.
- `frontend/src/pages/login.vue`, `register.vue`, `forbidden.vue`, `students/new.vue`,
  `students/[isu].vue`, `students/[isu]/edit.vue`.
- `frontend/src/composables/useCachedData.js`: кеш ответов поверх `useAsyncData`.
- `frontend/server/routes/api/[...path].js`, `api/openapi.json.js`, `health.js`: серверная часть Nuxt.

Удалено, потому что это делает сам Nuxt: `frontend/index.html`, `frontend/src/main.js`,
`vite.config.js`, `frontend/nginx/default.conf.template`. Версия на Vite и Nginx осталась в истории
git, коммит `88eb953`.

Изменено в существующем коде:

- `frontend/src/services/api.js`: клиент принимает `baseUrl`, чтобы на сервере ходить прямо в Java.
  Логика refresh не тронута.
- `frontend/src/services/students.js`: четыре функции обёрнуты в `createStudentsApi(request)`. На
  сервере у каждого запроса своё хранилище, поэтому `request` теперь передаётся снаружи.
- `frontend/src/stores/auth.js`: sessionStorage заменён на `useCookie`.
- `frontend/src/stores/students.js`: добавлены кеш страниц, серверная загрузка `load`, сброс кеша
  после изменений, обёртки `saveStudent` и `deleteStudent`.
- `frontend/src/services/studentUpdates.js`: событие `storage` теперь сообщает, что запись
  изменилась, и кеш сбрасывается целиком.
- Компоненты: `RouterLink` заменён на `NuxtLink`. Больше в них ничего не менялось.
- `package.json`: добавлены `nuxt` 4.6.4 и `@pinia/nuxt` 0.11.3, убраны `vite`,
  `@vitejs/plugin-vue` и прямая зависимость `vue-router`. Скрипты `dev`, `build`, `start`, `test:ui`
  переведены на Nuxt. `package-lock.json` пересобран.
- `Dockerfile.frontend`: сборка `nuxt build`, во второй стадии Node.js вместо Nginx.
- `compose.lab3.yaml`: у сервиса `frontend` переменные `BACKEND_HOST` и `BACKEND_PORT` заменены на
  `NUXT_API_BASE: http://web:8080`.
- `.gitignore`, `.dockerignore`: добавлены `.nuxt` и `.output`.
- `tests/frontend/validation.test.js`: новый путь импорта `safeRedirect`.
- `tools/check-student-sync.cjs`: сеанс подставляется через cookie.
- `README.md`, `CHANGELOG.md`: описана пятая лабораторная.

Каталоги `java-backend`, `server`, `static`, `templates` и документы прошлых лабораторных не
менялись.

## Состояние git

Ветка `lab-minimal`, последний коммит `88eb953 Complete Vue lab 4`. Ничего не закоммичено. Причина в
том, что в рабочем дереве уже лежали незакоммиченные правки по синхронизации окон от 17.11 (в
`services/students.js`, `stores/students.js`, `README.md`, `CHANGELOG.md` и два новых файла), и
изменения пятой лабораторной легли поверх них в те же файлы. Они сохранены и работают.

Переименования файлов уже стоят в индексе. Чтобы зафиксировать всё одним коммитом:

```bash
git add -A
git commit -m "Complete Nuxt lab 5"
```

`ONLY_FOR_AI`, `test-results`, `node_modules`, `.nuxt` и `.output` в git не попадают.

У файлов `Dockerfile.frontend`, `compose.lab3.yaml` и `.dockerignore` окончания строк приведены к
LF, как в индексе git. Часть остальных файлов git на macOS показывает изменёнными только из-за
окончаний строк CRLF. В Windows с `core.autocrlf` этого не будет.

## Что проверено

На production-сборке Nuxt с заглушкой API пройдены полностью:

- `tools/check-lab5-ui.cjs`. Сервер отвечает гостю 302, несуществующему адресу 404. HTML карточки и
  списка содержит данные до выполнения JavaScript, токенов в нём нет. Отсутствующий студент и ИСУ
  неверного формата дают 404, `/forbidden` даёт 403. Повторное открытие карточки не обращается к
  API, после сохранения карточка запрашивается заново. Работают CRUD, все фильтры, QUERY,
  сортировка, две страницы результатов. Просроченный access обновляется и сервером при загрузке
  документа, и браузером на странице. Проверены выход, регистрация USER, отсутствие у него кнопок
  изменения, ответ 403 от API, сетевая ошибка и ответ 500 с повтором, мобильный экран, Swagger.
- `tools/check-student-sync.cjs`. Создание, изменение и удаление появляются в соседнем окне и в
  отдельном сеансе.
- `npm test`: 14 unit-тестов.
- `npm run build` и `npm run dev`. Предупреждений о расхождении гидратации в консоли нет.
- `docker compose config`.

Не проверено: сборка образов и работа с настоящими WildFly и PostgreSQL.

## Материалы для защиты

| Файл               | Что в нём                                                                              |
| ------------------ | -------------------------------------------------------------------------------------- |
| `LAB5_DEFENSE.md`  | Ответы на все 15 вопросов: короткий ответ, механизм, пример из нашего кода, уточнения. В конце порядок демонстрации из 10 шагов и таблица частых вопросов |
| `LAB5_REPORT.md`   | Отчёт: цель, технологии, архитектура, таблица требований, страницы и права             |
| `LAB5_REVIEW.md`   | Что проверено, решения при переносе и ограничения                                      |
| `README.md`        | Запуск, структура, проверки                                                            |
| `CHANGELOG.md`     | Запись от 24.11.2026 со списком изменений                                              |
| `ONLY_FOR_AI/web_lb5.pdf`, `web_lb5.md` | Текст задания                                                     |

Готовиться удобно так: прочитать в `LAB5_DEFENSE.md` раздел "Сначала: что делает приложение теперь",
затем вопросы по порядку, открывая названные файлы кода. Три файла, которые почти наверняка попросят
показать: `frontend/src/middleware/auth.global.js`, `frontend/src/pages/students/[isu].vue` и
`frontend/nuxt.config.ts`.

Быстрые команды, которые показывают серверную часть без браузера:

```bash
curl -i -H "Accept: text/html" http://127.0.0.1:8080/students
curl -i -H "Accept: text/html" http://127.0.0.1:8080/does-not-exist
```

Первая возвращает 302 на `/login?redirect=/students`, вторая 404.

## Ограничения, о которых могут спросить

- Cookie с токенами доступна JavaScript, как раньше был доступен sessionStorage. Вариант с
  HttpOnly-cookie потребовал бы хранить сеанс на сервере Nuxt, а по заданию авторизация остаётся в
  Java.
- Cookie общая для вкладок. Если две вкладки одновременно обновят просроченный access, вторая
  получит отказ и сеанс завершится, потому что refresh в Java одноразовый.
- Фильтры списка не записываются в адрес страницы и сбрасываются после полного обновления, как и в
  четвёртой лабораторной.
- Потоковый рендер (`experimental.ssrStreaming`) не включён. Обновление токена и статус 404 должны
  попасть в заголовки ответа, а при потоковой отдаче заголовки уходят до конца рендера.
- Серверный кеш описания OpenAPI лежит в памяти процесса и сбрасывается при перезапуске контейнера.

## Чего нет в архиве

`node_modules`, `frontend/.nuxt`, `frontend/.output`, `dist` и `java-backend/target`. Это
зависимости и результаты сборки, они появляются после `npm ci`, `npm run build` и сборки Docker.
Старый каталог `dist` относился к сборке Vite и больше не используется.
