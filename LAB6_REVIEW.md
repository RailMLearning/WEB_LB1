# Проверка и аудит лабораторной работы №6

Дата проверки: 14.12.2026. Вариант: WebSocket.

## Соответствие требованиям методички

| Требование `Лабораторная 6.pdf` | Реализация в проекте | Статус |
| --- | --- | --- |
| Отдельный сервис на чистом Node.js | `realtime/server.js`, `websocket.js`, `journal.js`, `csv.js`, `imports.js` без внешних npm-зависимостей | Выполнено |
| Взаимодействие с клиентом по WebSocket | RFC 6455 поверх `node:http` Upgrade, одноразовые билеты, origin-проверка, Ping/Pong, backpressure | Выполнено |
| Разделение с Java-backend | Java отвечает за CRUD, JWT, роли и PostgreSQL; Node.js — за журнал, CSV и уведомления | Выполнено |
| Сохранение функциональности ЛР №5 | SSR в Nuxt 4, middleware, `/students/[isu]`, 404, кеширование и инвалидация, адаптивность | Выполнено |
| Журнал действий с сохранением после перезапуска | Транзакционный outbox (`V2__student_event_outbox.sql`) + append-only `student-audit.ndjson` с `fsync` и томом `lab6-audit` | Выполнено |
| Импорт/экспорт CSV с конфликтами состояний | Построчный импорт с отчётом по дубликатам ИСУ и ошибкам валидации; push-прогресс и восстановление активной задачи по WebSocket | Выполнено |
| Уведомления в реальном времени для ADMIN | Рассылка `student.created`, `student.updated`, `student.deleted` только ADMIN, USER получает 403 на билет, `/audit` и `/exchange` | Выполнено |
| Nginx как reverse proxy и маршрутизатор | `realtime/nginx.conf`: HTTP/1.1, `Upgrade` и `Connection` только на `/api/realtime/socket`, закрытый `/api/internal` | Выполнено |

## Найденные недочёты при аудите и внесённые исправления

1. **Размер страницы по умолчанию в Java (`InputValidator.java`):**
   - Восстановлено значение по умолчанию `size = 20` при сохранении максимума `100000` для экспорта CSV.
2. **Устойчивость NDJSON-журнала (`realtime/journal.js`):**
   - Исправлен расчёт смещений в байтах (поддержка `\r\n` без сдвига offsets) и добавлена безопасная обработка битой строки с `\n` в конце файла при перезапуске.
3. **WebSocket-транспорт и защита (`realtime/websocket.js`, `realtime/server.js`):**
   - Добавлена проверка заголовка `Connection: Upgrade` (RFC 6455 §4.2.1), устранён O(N²) `Buffer.concat` при приёме фрагментов, ограничено число continuation-кадров (`maxFragments = 256`), увеличен буфер `maxBuffer` до 1 МиБ, добавлена защита разбора JWT и `decodeURIComponent`, уточнена проверка `X-Total-Count` при экспорте.
4. **Фоновый импорт CSV (`realtime/imports.js`, `frontend/src/pages/exchange.vue`):**
   - Устранён ложный `conflict` при повторяющихся пустых ИСУ (`seen.add` только после подтверждения ИСУ);
   - Добавлен push-прогресс `csv.import.progress` по WebSocket и команда `csv.active` для восстановления задачи после обновления страницы, а также обработка пустого 0-байтного CSV и остановка таймеров при `403`.
5. **Очередь событий в Java (`StudentEvents.java`):**
   - Синхронизирована проверка `REALTIME_SERVICE_SECRET` (`length() >= 32`) с `RealtimeResource`; N+1 `DELETE` заменён одним пакетным `DELETE ... WHERE event_id IN (:ids)`.
6. **Frontend и middleware (`services/realtime.js`, `layouts/default.vue`, `pages/audit.vue`, `middleware/auth.global.js`):**
   - Остановка цикла реконнектов при `403`, закрытие сокета на `403`, jitter в exponential backoff, сохранение SSR-кеша при первом подключении WS (без лишнего `refreshList()`), восстановление `/audit` на 2+ странице после ошибки, проверка `realtimeOnly` перед `adminOnly`, лента последних 5 уведомлений.
7. **Docker Compose (`compose.lab6.yaml`, `compose.lab3.yaml`):**
   - Добавлена переменная `NUXT_REALTIME_BASE: http://realtime:8090` для Nitro-прокси `frontend`.

## Проверки

- Модульные и интеграционные тесты (`npm test`): **21/21** пройдены (включая новые тесты на восстановление `journal.js` после битой `\n`-строки и CRLF, пустые ИСУ и `csv.import.progress` в `imports.js`).
- Production-сборка Nuxt (`npm run build`): пройдена без ошибок.
