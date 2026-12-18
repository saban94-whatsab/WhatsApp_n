# Kapso WA

A Hebrew-first (RTL) WhatsApp operations workspace and PWA for managing customer conversations, Meta WhatsApp Cloud API messaging, order normalization, contact memory, and an optional local WhatsApp Web bridge server (**Noa**).

Built with React, TypeScript, Vite, Tailwind CSS, Firebase (Auth + Firestore), and Vercel serverless API routes.

---

## Key Features

- **Unified WhatsApp Inbox & Dual-Channel Routing**
  - Send and receive messages through **Meta WhatsApp Cloud API** or a **local bridge server** (via HTTPS tunnel such as Cloudflare Tunnel) with **Auto**, **Local**, and **Cloud API** routing modes.
  - Real-time status strip showing active route, bridge reachability, and clear diagnostics when a tunnel is offline or timed out.
  - Template management and Cloud API health checks.

- **Group Orders Intake & Normalization**
  - Monitors configured WhatsApp order groups and classifies incoming messages as **orders** or **inquiries**.
  - Extracts normalized Israeli phone numbers (`972XXXXXXXXX` / `05XXXXXXXX`), filters sender/metadata lines (`@lid`, `@s.whatsapp.net`, `@g.us`, contact icons), cross-references SKUs/deposits/delivery fees against the logistics dictionary, isolates unrecognized line items, and tracks Comax order recording history.

- **Knowledge Hub (Mobile-First PWA)**
  - Contact cards with strict **business vs. personal/family context isolation** and automatic `@lid` ↔ canonical phone number unification.
  - Link-based contact profile avatars (direct URLs or Google Drive links) stored with each contact.
  - Per-contact permanent knowledge rules, interactive **Noa Simulator**, and a read-only sync/outbox status view backed by IndexedDB for offline-first editing and automatic cloud retry.

- **Rami Workspace, Inquiries, Tasks & Calendar**
  - Dedicated workspace chat for querying/injecting knowledge rules, auditing conversation readiness scores, creating tasks, and closing open inquiries across both Firestore and the local bridge.
  - Scheduled calendar events view with Google Calendar template links.

- **Noa Server Studio**
  - Configure routing lists, blocked numbers/groups, menu trees, media assets, tool permissions, and system prompts, and generate the standalone Node.js bridge server script.

- **Push Notifications**
  - Optional OneSignal push notification dispatch routed exclusively through a server-side endpoint.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS 4, Lucide Icons, Motion, `vite-plugin-pwa`
- **Backend / Serverless Routes:** Express / Vercel-style handlers under `/api`
- **Database & Auth:** Firebase Authentication (Google Sign-In) & Cloud Firestore (hardened with `firestore.rules` and `@firebase/eslint-plugin-security-rules`)
- **AI Integration:** `@google/genai` (server-side Gemini API capability)
- **Notifications:** OneSignal REST API (server-side only)

---

## Project Structure

```text
.
├── api/
│   ├── noa/
│   │   ├── config.ts          # Dynamic config endpoint for the Noa server
│   │   └── contacts.ts        # Contact sync endpoint
│   ├── push/
│   │   └── onesignal.ts       # Server-side OneSignal push dispatcher
│   └── whatsapp/
│       ├── health.ts          # Cloud API connectivity check
│       ├── send.ts            # Outbound WhatsApp Cloud API messages
│       ├── templates.ts       # Approved template listing
│       └── webhook.ts         # Meta webhook verification & ingestion
├── src/
│   ├── components/
│   │   ├── knowledgeHub/      # Mobile-first PWA screens (Contacts, Card, Simulator, Sync, Knowledge)
│   │   ├── GroupOrdersIntakeView.tsx
│   │   ├── OrderMonitoringPanel.tsx
│   │   ├── MessageThread.tsx
│   │   ├── ConversationList.tsx
│   │   ├── RamiWorkspaceChatView.tsx
│   │   ├── LiveInquiriesTasksView.tsx
│   │   ├── RamiCalendarView.tsx
│   │   ├── NoaServerStudioView.tsx
│   │   └── ...
│   ├── data/                  # Defaults, contact profiles, and Noa server generator
│   ├── services/              # Firestore data layers, offline IndexedDB outbox, simulator & order normalization
│   ├── types/                 # Shared TypeScript interfaces
│   ├── firebase.ts            # Firebase SDK initialization & error wrapper
│   └── App.tsx
├── firebase-blueprint.json    # Firestore data schema blueprint
├── firestore.rules            # Hardened Firestore security rules
├── eslint.config.js           # Security rules ESLint configuration
├── .env.example               # Required environment variable names (no secrets)
└── vercel.json                # Deployment configuration
```

---

## Getting Started

### Prerequisites

- **Node.js** 18+ (20+ recommended)
- **npm**
- A **Firebase** project with Authentication (Google provider) and Firestore enabled
- *(Optional)* **Meta WhatsApp Cloud API** credentials
- *(Optional)* **Cloudflare Tunnel (`cloudflared`)** if connecting a local WhatsApp Web bridge server

### Installation

```bash
npm install
```

### Environment Configuration

Copy `.env.example` to `.env` (or configure the variables in your hosting platform's environment settings):

```bash
cp .env.example .env
```

Key variables defined in `.env.example`:

| Variable | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Server-side Gemini API key |
| `APP_URL` | Public URL where the app is hosted |
| `WHATSAPP_ACCESS_TOKEN` | Meta WhatsApp Cloud API access token |
| `WHATSAPP_PHONE_NUMBER_ID` | Meta WhatsApp business phone number ID |
| `WHATSAPP_BUSINESS_ACCOUNT_ID` | Meta WhatsApp Business Account ID (WABA) |
| `WHATSAPP_VERIFY_TOKEN` | Webhook verification token |
| `WHATSAPP_API_VERSION` | Graph API version (e.g. `v21.0`) |
| `GCP_PROJECT_ID`, `GCP_PROJECT_NUMBER`, `GCP_WORKLOAD_IDENTITY_POOL_ID`, `GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID`, `GCP_SERVICE_ACCOUNT_EMAIL` | Workload Identity Federation (OIDC) configuration for server-side Firestore access |
| `NOA_DYNAMIC_CONFIG_URL` | Endpoint polled by the local Noa server for live config |
| `NOA_SERVER_SECRET` | Shared secret authenticating local bridge config requests |
| `ONESIGNAL_APP_ID`, `ONESIGNAL_REST_API_KEY`, `ONESIGNAL_TARGET_EXTERNAL_IDS` | Server-side push notification configuration |

> **Security:** Never place private tokens or API keys in client-side `VITE_*` variables or commit `.env` files to source control.

---

## Development & Verification Scripts

```bash
# Start local development server (port 3000)
npm run dev

# Type-check the codebase
npm run lint

# Build production bundle
npm run build

# Preview production build locally
npm run preview

# Lint Firestore security rules
npx eslint firestore.rules

# Clean build artifacts
npm run clean
```

---

## Connecting a Local Bridge Server (Optional)

When using the app over **HTTPS**, browsers block direct requests to `http://localhost:3001`. Expose your local bridge over HTTPS using Cloudflare Tunnel:

```bash
npx cloudflared tunnel --url http://localhost:3001
```

Then in the app's chat routing bar:
1. Click **הגדר כתובת** (*Set URL*).
2. Paste the generated `https://<subdomain>.trycloudflare.com` URL.
3. Click **שמור ובדוק חיבור** (*Save & Test Connection*).

> Note: Ephemeral `trycloudflare.com` quick tunnels change URLs whenever `cloudflared` restarts. While the bridge is offline, **Auto** mode automatically routes outbound sends through **Cloud API**.

---

## Security & Data Model

- Firestore access is governed by strict rules in `firestore.rules` aligned with `firebase-blueprint.json` (verified email checks, owner/admin scoping, strict key allowlists, size bounds, and immutable creation timestamps).
- Run `npx eslint firestore.rules` and redeploy rules after any schema or rule modification.
- Review and customize admin checks and access rules in `firestore.rules` before sharing a deployment broadly.
