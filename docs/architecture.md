# Architecture

```
Browser ── /api/v1 ──> Express API ──> MongoDB
                          │  └── worker (reminders, due notices)
                          ├── AI, speech, search and email providers
                          ├── private file folder
                          └── Redis (optional)
```

The website never talks to a provider directly. `packages/shared-validation` holds one set of input rules, used by website forms and by the API.

## Assistant and approvals

1. The website posts a message to `/assistant/chat` and reads the reply as a stream of events.
2. The API sends the provider recent messages, the user's response settings, relevant memories (when memory is on) and a list of tools.
3. Tools that only read (tasks, events, files, web search) run immediately and always filter by the signed-in user.
4. Tools that change or send something never run. They create an *action request* containing the exact content, a hash of it and a 24-hour expiry.
5. The user approves, edits or rejects the card. Approval is one atomic database update that matches the owner, the pending status, the expiry and the hash of what was displayed. A second click, a changed request or an expired one cannot execute.
6. The result is stored on the request and in the activity log.

Text from web pages and files is passed to the model marked as untrusted. The approval step is the real protection: even a manipulated model cannot change data by itself.

## Provider adapters

`apps/api/src/ai` defines small interfaces for text, embeddings, speech-to-text and text-to-speech. `src/integrations` does the same for search, email and storage. To add a provider, implement the interface, register it in the matching `index.ts` or module, and allow its name in `src/config/env.ts`.

## Memory

A memory is saved only when the user writes it or approves a suggestion. Content that looks like a password, ID or account number is refused. With an embeddings provider, relevant memories are chosen by meaning; otherwise by keywords and recency. Turning memory off stops both reading and saving.

## Accounts

Access tokens last 15 minutes and are kept in the page's memory. Each request also checks that the session still exists, so signing out takes effect at once. The refresh token is an httpOnly, SameSite=Strict cookie, stored hashed and replaced on each use; reuse of an old one ends the session. Mobile clients send `X-Client-Type: mobile` and receive the refresh token in the response body.

## Reminders

The worker checks MongoDB every 10 seconds. Schedules live in the database, so a restart does not lose them. Each user's time zone decides what "tomorrow at 6 PM" means, including across daylight-saving changes.
