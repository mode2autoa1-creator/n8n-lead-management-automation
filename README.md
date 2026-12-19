# Lead Tracking & Team Automation

**n8n · Telegram · Google Sheets.** One Telegram group where the team sees every inquiry, claims it with one click, and nothing gets lost.

![n8n](https://img.shields.io/badge/n8n-workflow-EA4B71?logo=n8n&logoColor=white)
![Telegram Bot API](https://img.shields.io/badge/Telegram-Bot%20API-26A5E4?logo=telegram&logoColor=white)
![Google Sheets](https://img.shields.io/badge/Google-Sheets-34A853?logo=googlesheets&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-tested%20logic-F7DF1E?logo=javascript&logoColor=black)
![Status](https://img.shields.io/badge/status-in%20production-success)

![Cover](docs/screenshots/01_Cover.png)

> **Implemented and in use · Sample data in all examples.** Chat IDs, spreadsheet IDs, webhook secrets and credentials are replaced with placeholders. The studio's own brand appears as the example account on the Threads and website slides.

---

This one is a working system, and the part I am proudest of is small: how two people can click "Take" on the same lead at once. Google Sheets cannot do "check, then write" atomically, so instead of fighting it I append every click and let the earliest row win. I wrote a simulation to check that choice instead of trusting it (results below).

## At a glance

| | |
|---|---|
| **Business outcome** | Every inquiry from four channels lands in one team queue with exactly one owner, a response-time SLA and a daily performance digest. |
| **Core business rules** | First claim wins · unclaimed leads are re-surfaced after 2 hours, checked every 30 minutes · daily digest counts received / claimed / replied, median and maximum time-to-claim, and leads unclaimed past a 60-minute SLA · duplicates and spam are tagged, not deleted. |
| **Security by design** | Shared-secret webhook authentication · input sanitisation · team-only actions via allow-list · alert text escaped and truncated · alert cooldowns. |
| **Quality evidence** | 31 unit tests on the business logic · concurrency simulation proving zero double ownership with the chosen design (vs 200/200 with the naive one). |
| **Start reading here** | [`src/lead-queue-logic.js`](src/lead-queue-logic.js) (business rules) → [`test/lead-queue-logic.test.js`](test/lead-queue-logic.test.js) → [`simulations/claim_race_simulation.py`](simulations/claim_race_simulation.py) → [`workflows/lead-queue.json`](workflows/lead-queue.json) |

---

## The problem

Inquiries arrive from a website form, Instagram, Threads and Telegram. Nobody knows who is handling which lead, two people sometimes answer the same client, others wait for hours, and there is no single log of what happened.

## The solution

An n8n system built around a Telegram forum group and a Google Sheets journal:

- **Every inquiry becomes a card** in the right topic of the team's Telegram group (website, Instagram, digest, alerts).
- **One-click ownership:** buttons *Take*, *Duplicate / spam*, *Replied*. Exactly one person wins a claim, and the card shows who took it and when.
- **Manual intake in seconds:** a team member registers a lead from Instagram or a call with `/lead name, contact, message`; Google Sheets updates automatically.
- **Website integration:** the site form posts to an authenticated n8n webhook; visitors can also start a conversation with the bot, and the team replies from the group.
- **Reminders and a daily digest:** unclaimed leads trigger a reminder; every morning the team gets received / claimed / replied counts and time-to-claim.
- **Alerts:** workflow errors go to a separate topic as short, escaped messages; repeated alerts of the same kind have a 30-minute cooldown.

## How each channel reaches the queue

| Channel | How it gets in | In this workflow export |
|---|---|---|
| Website form | Authenticated n8n webhook creates the card automatically | Yes (`Webhook` node, shared-secret header) |
| Telegram | Visitors and the team write to the bot and the group; the team registers leads with `/lead name, contact, message` | Yes (`Telegram Trigger`) |
| Instagram Direct | Connected through the Instagram API: a message notification appears in the team group (slide 2); the lead is then registered with `/lead` (manual intake, slide 4) | The API connection is a separate step and is not part of this export; the export handles `/lead` with `source = instagram` |
| Threads replies | Connected through the Threads API: a reply notification appears in the team group (slide 3) | The API connection is a separate step and is not part of this export |

From the moment a card exists, claiming, status, reminders, the daily digest and the Google Sheets journal work the same way for every channel. The Instagram and Threads API connections that post notifications into the group are not included in the published workflow export; everything from the card onwards is.

## Screenshots

The slides show the sheet tabs as *Leads*, *Activity Log* and *Conversations* for readability; in the workflow they are the Ukrainian tabs `Заявки`, `Взяття` and `Діалоги`.

| Instagram Direct → Telegram | Threads reply monitoring |
|---|---|
| ![](docs/screenshots/02_Instagram_Direct.png) | ![](docs/screenshots/03_Threads_Reply_Monitoring.png) |
| **Telegram → Google Sheets** | **Website → Telegram** |
| ![](docs/screenshots/04_Telegram_to_Google_Sheets.png) | ![](docs/screenshots/05_Website_Telegram_Integration.png) |
| **Reminders & daily reports** | **Behind the automation** |
| ![](docs/screenshots/06_Automated_Reminders_Daily_Reports.png) | ![](docs/screenshots/07_Automation_Architecture.png) |

## Architecture

```mermaid
flowchart LR
    WEB[Website form] -->|POST + shared secret| WH[n8n Webhook]
    TG[Telegram group & bot] -->|messages, /lead, button clicks| TT[Telegram Trigger]
    WH --> P[Parse & validate lead]
    TT --> R[Router]
    R --> P
    R --> C[Claim handler]
    P --> J[(Google Sheets<br/>Leads · Claims · Conversations)]
    P --> CARD[Card in topic]
    C --> J
    C --> W[Resolve winner<br/>first claim row]
    W --> UPD[Update card · answer callback]
    S[Schedule · every 30 min] --> REP[Reminders & daily digest] --> TG
    ERR[Error trigger] --> AL[Short escaped alert] --> TG
```

### Decisions and trade-offs

| Decision | Why I chose it |
|---|---|
| **Append-only claim log, the first row wins** | "Check status, then write" is not atomic in Google Sheets. Appending every click and picking the first row per lead removes double ownership. The included simulation shows the difference: *read-then-write* gave 200 of 200 leads two or more owners, *append-then-check-first* gave 0. |
| **Business logic in plain, tested JavaScript** | Parsing, card text, claim resolution, digest and reminders live in a module with **31 unit tests**, and the same code runs inside n8n Code nodes. |
| **Webhook protected with a shared-secret header**, input validated and length-limited | The public form endpoint cannot be used to inject fake leads or break the cards. |
| **Short, escaped error alerts with cooldowns** | Alert text is HTML-escaped and truncated (about 300 to 500 characters), and repeated alerts of the same kind are held for 30 minutes, so a failing node cannot flood the team. |
| **Team-only actions** checked against an allow-list | Visitors cannot press team buttons or read the journal. |

## What's in this repository

```
workflows/
  lead-queue.json                 Main n8n workflow (84 nodes), sanitised export
src/
  lead-queue-logic.js             Lead parsing, cards, claim resolution, digest, reminders, alerts
test/
  lead-queue-logic.test.js        31 unit tests (node:test)
simulations/
  claim_race_simulation.py        Concurrent-claim simulation: naive vs append-only
docs/screenshots/                 Portfolio slides (synthetic data)
```

> The bot and the team interface are in Ukrainian (the original market), so node names and message texts in the workflow are Ukrainian. The code and documentation are in English.

## Run the tests

```bash
npm test                                      # Node.js 20+, no dependencies
python3 simulations/claim_race_simulation.py  # Python 3.9+
```

## Import the workflow

1. Import `workflows/lead-queue.json` into n8n.
2. Create credentials for Telegram (bot token) and a Google service account, then select them on the nodes.
3. Replace the placeholders: `<TELEGRAM_GROUP_CHAT_ID>`, `<TEAM_MEMBER_TELEGRAM_ID_1/2>`, `<LEADS_SPREADSHEET_ID>`, `<DIALOGS_DATA_TABLE_ID>`, `<WEBHOOK_SHARED_SECRET>`.
4. Create the Google Sheet tabs `Заявки` (leads), `Взяття` (claims) and `Діалоги` (conversations), and a forum group with topics for website leads, Instagram, digest and alerts.

## Security & reliability

| Threat or failure | Control in this build |
|---|---|
| Fake or malicious leads sent to the public form endpoint | Webhook accepts only requests with the shared-secret header; payload is validated and length-limited, and the endpoint is rate-limited (30 requests per hour) with a 10-minute duplicate check, before anything reaches the team. |
| Outsiders pressing team buttons or reading the journal | Every callback and command is checked against a team allow-list. |
| Two people claiming the same lead at once | Append-only claim log; the earliest row per lead is the single source of truth. |
| Error details flooding or breaking the chat | Alerts are HTML-escaped and truncated before posting to the alerts topic. |
| A failing node flooding the team chat | Specific alerts have 30-minute cooldowns. |
| Secrets in this repository | None: chat IDs, spreadsheet IDs, webhook secret and credentials are placeholders. |

## Tech stack

n8n (Telegram Trigger, Webhook, Code, Switch, IF, Google Sheets, Data Tables, Schedule, Error Trigger) · Telegram Bot API (forum topics, inline buttons, callback answers) · Google Sheets API · JavaScript · Python

## My role

I mapped the as-is and to-be lead process, designed the data model and claim logic, built the n8n workflows, wrote and tested the business logic, and set up alerts and reporting.

I built it with Claude Code as my pair programmer. The requirements, business rules, design decisions and testing are mine.

## Can be adapted for

Other lead sources (forms, email, ads, CRMs), automatic intake where the platform API allows it, CRM sync, SLA rules per team, multi-team routing.

---

*This repository is a portfolio showcase. See [LICENSE](LICENSE).*
