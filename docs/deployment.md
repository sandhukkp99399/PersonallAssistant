# Deployment

The API can serve the website from the same address. This is the recommended setup: one process, one origin, and cookies work without extra configuration.

## Before you start

- A server or container host with a persistent disk, and MongoDB with authentication turned on
- A domain with HTTPS. The API refuses to start in production with a plain `http` address, except localhost
- Credentials for the services you want (see the [README](../README.md#connect-the-services))

## Settings that matter in production

| Setting | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `WEB_APP_URL` | The public address, such as `https://assistant.example.com` |
| `MONGODB_URI` | Includes a username and password |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Two different random values: `openssl rand -base64 48` |
| `TRUST_PROXY` | Number of proxies in front of the API, usually `1`. If wrong, rate limits treat visitors as one address or can be evaded |
| `FILE_STORAGE_PATH` | A folder on the persistent disk, outside any public web folder |
| `EMAIL_*` | Needed for password reset and verification |

Store secrets in your host's secret manager, not in the repository.

## Without containers

```sh
npm ci
npm run build
NODE_ENV=production npm start
```

Run it under a process manager such as systemd, and put a proxy that provides HTTPS in front. Turn off response buffering for `/api/v1/assistant/chat` so replies stream.

## With Docker

```sh
npm run setup                  # or create apps/api/.env yourself
docker compose up --build -d   # http://localhost:5000
```

`docker-compose.yml` starts the app, MongoDB and Redis on a private network with only the app reachable, and only from this machine. For a public server, set `WEB_APP_URL` and `TRUST_PROXY` and put an HTTPS proxy in front.

These container files have not been run yet: Docker was not available where the project was built. Try them in a test environment first.

## More than one instance

Set `REDIS_URL`, give every instance the same file folder, and set `RUN_WORKER=false` on all but one.

## Backups and updates

Back up the database (`mongodump`) and the file folder together, and practise a restore. Deleted accounts remain in old backups until those expire, so choose a retention period and tell users. Before an update, take a backup and run `npm test`. Watch `/health` and the JSON logs; provider failures are logged without message content.
