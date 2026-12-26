# API

Base path: `/api/v1`. Bodies are JSON unless noted. Send `Authorization: Bearer <access token>` on everything except the first six auth endpoints. Exact input rules are in [shared-validation](../packages/shared-validation/src/index.ts) and response shapes in [shared-types](../packages/shared-types/src/index.ts).

`POST /auth/refresh` also needs the header `X-Client-Type: web` or `mobile`. It blocks forged cross-site requests, and without it the API returns 400.

Errors look like this, with `fields` present for invalid input:

```json
{ "error": { "code": "validation_failed", "message": "…", "fields": { "title": "Title is required" } } }
```

Lists accept `page` and `limit` (up to 100) and return `{ items, total, page, limit }`. Dates are ISO 8601; a date without an offset is read in the user's time zone. Another user's item returns 404.

| Area | Endpoints |
| --- | --- |
| Sign-in, no token | `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/verify-email` |
| Account security | `GET /auth/me`, `POST /auth/logout`, `/auth/logout-all`, `/auth/change-password`, `/auth/resend-verification`, `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `PUT /auth/push-token` |
| User | `GET, PATCH, DELETE /users/me`, `GET /users/me/export` |
| Chat | `POST /assistant/chat`, `GET, POST /assistant/conversations`, `GET, PATCH, DELETE /assistant/conversations/:id` |
| Voice | `POST /voice/transcribe` (multipart `audio`), `POST /voice/speak` (returns audio) |
| Workspace | `GET, POST` and `GET, PATCH, DELETE /:id` on `/tasks`, `/reminders`, `/calendar/events`, `/goals`, `/notes` |
| Reminders | `POST /reminders/:id/snooze`, `POST /reminders/:id/complete` |
| Memory | `GET, POST, DELETE /memory`, `PATCH, DELETE /memory/:id`, `GET, PATCH /memory/settings` |
| Files | `POST /files/upload` (multipart `file`), `GET /files`, `GET, DELETE /files/:id`, `GET /files/:id/content` |
| Approvals | `GET /actions/pending`, `GET /actions/history`, `POST /actions/:id/approve`, `/reject`, `/cancel` |
| Search | `GET /search?q=&category=web\|news&page=`, `POST /search/:id/explain`, `GET, DELETE /search/history` |
| Other | `GET /notifications`, `POST /notifications/read-all`, `POST /notifications/:id/read`, `GET /activity`, `GET /dashboard`, `GET /capabilities` |

`GET /health` (no `/api/v1`) returns 200 when the database is connected and 503 otherwise.

## Chat stream

`POST /assistant/chat` returns server-sent events. Each `data:` line is one JSON object with a `type`: `start` (the conversation), `text` (a piece of the reply), `tool`, `action` (a request to approve), `done` (the saved message) or `error`. Closing the connection stops generation and keeps the partial reply.

## Approving

Send back the `payloadHash` of the version that was displayed, plus `payload` if the user edited it. Anything already decided, changed or expired is refused.

## Unavailable features

A feature without credentials returns 503 with code `not_configured`. `GET /capabilities` lists what is available.
