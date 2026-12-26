# Personal Assistant

A private workspace for tasks, reminders, calendar, goals, files and notes, with an AI assistant that prepares changes and waits for your approval before saving or sending anything.

## Run it locally

You need Node.js 22.12 or later and MongoDB (local, or a hosted connection string).

```sh
npm install
npm run setup     # creates apps/api/.env with random secrets
npm run dev       # website on http://localhost:5173, API on http://localhost:5000
```

If MongoDB is not at `mongodb://127.0.0.1:27017`, set `MONGODB_URI` in `apps/api/.env` first. Without an email provider, verification and password-reset links are printed in the API's terminal during development.

## Connect the services

Everything except the features below works with no credentials. A feature without credentials says so in the app; it never shows made-up content. Put credentials in `apps/api/.env` and restart. They stay on the server.

| Feature | Settings | Where to get a key |
| --- | --- | --- |
| Assistant (Claude) | `AI_PROVIDER=anthropic`, `AI_API_KEY` | platform.claude.com |
| Assistant (OpenAI or compatible) | `AI_PROVIDER=openai`, `AI_API_KEY`, `AI_MODEL`, optional `AI_BASE_URL` | platform.openai.com or your provider |
| Assistant (Google Gemini) | `AI_PROVIDER=openai`, `AI_API_KEY`, `AI_MODEL=gemini-3.5-flash-lite`, `AI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/` | aistudio.google.com |
| Web search | `WEB_SEARCH_PROVIDER=tavily` or `brave`, `WEB_SEARCH_API_KEY` | tavily.com, brave.com/search/api |
| Voice input and output | `STT_PROVIDER=openai`, `STT_API_KEY`, `TTS_PROVIDER=openai`, `TTS_API_KEY` | platform.openai.com |
| Memory matching by meaning | `EMBEDDING_PROVIDER=openai`, `EMBEDDING_API_KEY` | platform.openai.com |
| Email | `EMAIL_PROVIDER=smtp` with `SMTP_URL`, or `resend` with `EMAIL_API_KEY`; plus `EMAIL_FROM` | your mail host, resend.com |

The default Claude model, `claude-opus-5-6`, requires 30-day data retention on the Anthropic account. If your organization uses zero data retention, set `AI_MODEL=claude-opus-5-5`. When a safety check declines a request, the Claude adapter lets Anthropic retry it on a fallback model.

All settings are described in [apps/api/.env.example](apps/api/.env.example).

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the API and website with live reload |
| `npm run build`, `npm start` | Builds both, then serves both from the API's port (set `NODE_ENV=production`) |
| `npm run typecheck`, `npm run lint`, `npm run format` | Static checks and formatting |
| `npm test` | API and website tests. The API tests need MongoDB and use temporary `pa_test_…` databases |
| `npm run test:e2e` | Drives the production build in Microsoft Edge (`BROWSER_CHANNEL=chrome` for Chrome) |

## Layout

- `apps/api`: Express API and the background worker
- `apps/web`: React website
- `apps/mobile`: reserved for the mobile app, not started
- `packages`: types, validation rules and API client shared by the apps

More: [architecture](docs/architecture.md), [API](docs/api-documentation.md), [deployment](docs/deployment.md).

## Not included yet

- Mobile app and push delivery. The API can store a device's push token but does not send pushes. Browser notifications appear only while the app is open in a tab.
- Google or other social sign-in.
- Connections to a user's own calendar, mailbox or cloud drive.
- The optional finance companion.
- Cloud file storage and malware scanning of uploads. Files go to a private folder on the server's disk; type and size are checked.
- An error-monitoring service. The API writes structured JSON logs.
