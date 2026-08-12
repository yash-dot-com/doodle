# Doodle

Doodle is a focused, AI-assisted daily task planner built with Expo and React Native. Instead of filling out task forms, a person can **offload a thought** in plain language, such as “remind me to send the proposal tomorrow” or “mark the grocery run complete.” The app interprets the request, updates the local task list, and shows what it did.

### UI UX 
<img width="1021" height="750" alt="image" src="https://github.com/user-attachments/assets/86b8fc8c-74bc-4cb4-a618-c5200ad12ddb" />

## What it does

- Shows one day at a time in a horizontally swipeable calendar.
- Creates one or more tasks from natural-language input.
- Assigns optional `low`, `medium`, or `high` priority; tasks without a stated priority use `none`.
- Lets people tap a task to complete or reopen it.
- Lets the AI find, complete, reprioritize, reschedule, or delete existing tasks everything done by AI reasoning and operating the tools, basically the backend APIs exposed to it.
- Displays an in-app activity trail while the AI is working.
- Persists tasks on the device with SQLite, so they remain available between app launches.

Tasks without a date are added to the day currently on screen. Relative dates such as “tomorrow” are interpreted from the real current date.

## Tech stack

- Expo SDK 54, React Native, TypeScript, and Expo Router
- `expo-sqlite` for on-device task storage
- OpenAI Chat Completions with function calling for task actions

## Run locally

Prerequisites: Node.js and a working Expo development environment. For iOS, use macOS with Xcode; for Android, use Android Studio or a physical device.

```bash
npm install
npm start
```

From the Expo CLI, choose an available target. The convenience commands below start a target directly:

```bash
npm run ios
npm run android
npm run web
```

Run the static checks with:

```bash
npm run lint
```

## Project structure

```text
app/
  HomeScreen.tsx   Main screen, date carousel, task UI, and AI interaction state
services/
  ai.ts            AI agent loop and task-management tool definitions
  db.ts            SQLite schema, migrations, and task data operations
assets/images/     App icon, splash, and platform image assets
app.json           Expo application configuration
```

## How the app works

1. On launch, `HomeScreen` initializes the local `mind_dump_local.db` database.
2. The screen loads tasks for the selected date, ordered by priority and then creation order.
3. An offloaded thought is sent to `processBrainDump` in `services/ai.ts`.
4. The AI may call the local task tools—read, search, create, update status, update priority, reschedule, and delete—up to eight times.
5. The screen receives live action updates, refreshes the selected date’s tasks, and shows a short result message.

## Data model

The `todos` table contains:

| Field | Meaning |
| --- | --- |
| `id` | Auto-incrementing task ID |
| `date_key` | Task date in `YYYY-MM-DD` format |
| `text` | Task title |
| `is_completed` | `0` for pending, `1` for complete |
| `priority` | `none`, `low`, `medium`, or `high` |

## Current scope

The app is intentionally lightweight: all task data stays on the current device, there is no sign-in or cloud sync, and the interface currently consists of the main planner screen.

## Product roadmap

- [x] Local onboarding: user name and BYOK setup.
- [x] Local settings: edit name and delete/replace saved API key.
- [x] Personalized AI system prompt using the user's name.
- [x] Add optional task time and priority dropdown grouping.
- [x] Give AI current-date task context and compact recent conversation memory.
- [x] Expand AI database tools for exact-day, range, keyword, and ID lookups plus verified edits.
- [x] Require editable review/confirmation cards for every AI task change.
- [x] Feed approved and declined AI proposals back into recent context.
- [x] Add manual task creation, editing, and long-press deletion.
- [x] Split Dashboard and Doddle AI into separate pill tabs.
- [x] Add daily progress and priority/task dropdowns.
- [x] Add notification permission and a configurable daily planning reminder.
- [ ] Apply the final screenshot-led UI polish.
