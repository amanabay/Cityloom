# Cityloom — Multi-Agent Urban Planning Simulator

**Cityloom** is a multi-agent urban planning commission that negotiates over
**real OpenStreetMap parcels**. Built for the **Qwen Cloud Global AI Hackathon**
(agent-society track).

A **Coordinator** turns a district brief into domain goals for four specialists
(**Zoning**, **Transportation**, **Sustainability**, **Economic**). Agents
propose in parallel on a shared parcel set, raise typed conflicts, and resolve
them through rules, voting, weighted mediation, or a human council vote. The map
shows **volumetric color-blend overlays** where agents disagree; every mutation
is an event in the transcript and replay.

| | |
|---|---|
| **Stack** | Next.js 16 · deck.gl 9 · MapLibre · turf.js · Zustand · **Redis** |
| **Agents** | Qwen Cloud (OpenAI-compatible) · MCP zoning + parcel tools |
| **Data** | OpenStreetMap / Overpass · high-density demo neighborhoods |
| **Infra** | Docker Compose: Redis 7 + MCP zoning/parcel servers |
| **License** | [MIT](./LICENSE) |

---

## Live demo

| | |
|---|---|
| **Demo video** | **[Watch on YouTube](https://youtu.be/sQXvvdZNzI0)** |
| **App** | **[http://cityloom.duckdns.org](http://cityloom.duckdns.org)** |
| **Health** | [http://cityloom.duckdns.org/api/health](http://cityloom.duckdns.org/api/health) |
| **Host** | Alibaba Cloud Simple Application Server (Docker + Nginx + Redis) |

Open the app link, pick a quick-pick neighborhood, and run a commission.
Expect cold starts and Overpass rate limits on first load of a new area.

---

## Features

- **Real footprints** — ingest OSM buildings, streets, parks, transit, and POIs for a drawn or quick-picked study area  
- **Site brief** before agents run — green cover, density, streets, features with sources  
- **Four domain agents + coordinator** with skills (`lib/skills/*/SKILL.md`), structured JSON, and MCP grounding  
- **Conflict map** — volumetric additive blend, shockwave on resolution, constraint gauges  
- **Plan score & impact pillars** — before → after metrics, decision report, citizen critiques  
- **Exports** — plan PDF, GeoJSON, CSV benchmark, browser-side plan story (`/plan/[id]`)  
- **Demo tools** — simulate agent failure, hand-place on unlocked parcels, session archive  

---

## Quick start

```bash
cp .env.example .env.local   # set QWEN_API_KEY (+ REDIS_URL if needed)
npm install
npm run dev:infra            # Redis + MCP servers via Docker (once)
npm run dev                  # Next.js HMR → http://localhost:3000
# or: npm run dev:all        # infra + Next in one step
```

### Environment

| Variable | Purpose |
|----------|---------|
| `QWEN_API_KEY` | Required for live agents |
| `REDIS_URL` | Session store (default `redis://localhost:6379`) |
| `DOMAIN_MODEL` | Specialists (default `qwen-turbo`) |
| `COORDINATOR_MODEL` | Mediation / report (default `qwen-plus`) |
| `CITIZEN_MODEL` | Citizen personas (default `qwen-turbo`) |

See `.env.example` for MCP URLs and deployment-related keys.

---

## Redis (session store)

Redis is a first-class part of the local and production stack — not an afterthought.

| | |
|---|---|
| **Image** | `redis:7-alpine` (Docker Compose) |
| **Default URL** | `redis://localhost:6379` (`REDIS_URL`) |
| **Used for** | Server-side commission sessions (write-through, **4h TTL**), quick-pick area cache (**7d TTL**) |
| **Code** | `lib/server/redisSessionStore.ts` · wired from `lib/server/sessionManager.ts` |
| **Health** | `GET /api/health` → `{ redis: { ok, latencyMs, url } }` |

**What it does**

- Persists session metadata + `CityState` so a **process restart** can still look up a session and report completed / error / interrupted status (honest “session ended” on dead SSE, not a hang).
- Supports multi-browser demos via cached quick-pick area payloads.
- Production Compose starts Redis first; MCP and the app wait until Redis is healthy.

**Local commands**

```bash
npm run dev:redis            # Redis only
npm run dev:infra            # Redis + MCP zoning + MCP parcel
npm run dev:all              # infra + next dev

# Verify
docker ps --filter name=cityloom-redis
curl -s http://localhost:3000/api/health | jq .redis
# → { "ok": true, "latencyMs": …, "url": "redis://localhost:6379" }
```

**Graceful fallback:** if Redis is down or `REDIS_URL` is unreachable, Cityloom
keeps running on an **in-memory** session map and logs a warning. Live single-tab
demos still work; you lose restart survival and cross-instance session lookup.
For judging and multi-user demos, keep Redis up via `npm run dev:infra`.

---

## Demo path (judges)

1. Landing → **quick-pick** a high-OSM-density core:  
   **Mitte (Berlin)** · **City of London** · **Centrum (Amsterdam)** · **Le Marais (Paris)** · **Lower Manhattan**  
2. Wait for ingest → read **site brief** chips.  
3. Pick a **plan template** or type a brief → **Start commission**.  
4. Watch the hearing: constraint gauges, timeline, conflict cards, volumetric blend.  
5. Optional: **Simulate agent failure** · **Show sample conflict**.  
6. Certificate → scores · **Evidence %** · **Download PDF**.  
7. **View plan story** (`/plan/[id]`) · **New session** (archive stays in browser).  
8. Repeat on a second neighborhood to show generality.

---

## Scripts

```bash
npm run dev:infra     # Docker: Redis + MCP servers
npm run dev:redis     # Docker: Redis only
npm run dev:mcp       # Docker: MCP servers only
npm run dev           # Next.js HMR (expects REDIS_URL + MCP if using live sessions)
npm run dev:all       # infra + Next

npm test              # rules, grounding, negotiation, adjacency, score, site brief, …
npm run benchmark     # offline protocol harness → artifacts/*.csv
npm run check:qwen    # verify API key / model reachability
npm run build         # production build
npm start             # serve production build
```

**Benchmark note:** the offline harness validates the *protocol* with scripted
agents. Live multi-agent scores come from interactive sessions with real Qwen + MCP.

---

## Tech stack

| Layer | Choice | Role |
|-------|--------|------|
| App | Next.js 16 App Router | UI + API routes |
| Map | deck.gl 9 + MapLibre | Parcels, conflicts, diff swipe |
| Geometry | turf.js (`lib/geo/*`) | Clip, adjacency, metrics |
| Data | OSM / Overpass + IndexedDB cache | Real-world study areas |
| Agents | Qwen Cloud (OpenAI SDK) | Domain + coordinator + citizens |
| Tools | MCP (zoning + parcel) | Prefetch + tool-call loop + grounding |
| Client state | Zustand | Map UI, negotiation UI, area drawing |
| Server sessions | **Redis 7** (+ in-memory fallback) | Commission TTL, restart-safe lookup |
| Deploy | Docker Compose · Alibaba Cloud | Redis + MCP + app health chain |

### Agent sophistication

| Piece | Default | Notes |
|-------|---------|--------|
| Domain specialists | `qwen-turbo` | Parallel proposals + native tools |
| Coordinator | `qwen-plus` | Decompose, mediate, decision report |
| Citizens | `qwen-turbo` | One-shot critiques after commit |
| Skills | `lib/skills/*/SKILL.md` | Loaded into domain system prompts |
| Grounding | `validate_grounding.ts` | Citations vs per-round MCP ledger |
| Resilience | backoff + `[FALLBACK]` proposals | Demo failure simulation in UI |

Also: JSON `response_format` + truncation repair, prompt-prefix caching, multi-turn
mediation history, token ledger in Plan Score, council vote on final-round ties.

---

## Architecture

Submission diagrams (PNG) live under [`docs/diagrams/`](./docs/diagrams/).  
Sources are also available as Mermaid (`.mmd`) for editing.

### 1. System architecture — frontend, backend, Qwen Cloud, data

How the browser UI, Alibaba Cloud host (Nginx + Docker), Redis, MCP, and
**Qwen Cloud (DashScope)** connect. LLM keys never leave the server.

![Cityloom system architecture](./docs/diagrams/01-system-architecture.png)

| Layer | Components |
|-------|------------|
| **Frontend** | Next.js UI, deck.gl / MapLibre, Zustand, IndexedDB OSM cache |
| **Edge / host** | Alibaba **Simple Application Server** · Nginx · Docker Compose |
| **Backend** | App Router API + SSE · Redis sessions · MCP zoning/parcel |
| **AI** | **Qwen Cloud** via OpenAI-compatible DashScope (`qwen-turbo` / `qwen-plus`) |
| **Map data** | OpenStreetMap Overpass (client + cache) |

```mermaid
flowchart TB
  subgraph Client[Browser Frontend]
    UI[Next.js UI · deck.gl MapLibre]
    ZS[Zustand stores]
    IDB[IndexedDB OSM cache]
  end
  subgraph SAS[Alibaba Cloud SAS]
    NGX[Nginx reverse proxy]
    NEXT[Cityloom Next.js API + SSE]
    REDIS[(Redis 7 sessions)]
    MCPZ[MCP Zoning]
    MCPP[MCP Parcel]
    NGX --> NEXT
    NEXT <--> REDIS
    NEXT --> MCPZ
    NEXT --> MCPP
  end
  QWEN[Qwen Cloud · DashScope]
  OSM[OpenStreetMap · Overpass]
  UI -->|HTTPS| NGX
  NEXT -->|server-side API key| QWEN
  UI -.-> OSM
```

### 2. Multi-agent pipeline (Qwen Cloud)

Coordinator decomposes the brief; four specialists call **MCP tools**, propose
on **shared parcels**, then negotiate geometric conflicts.

![Cityloom multi-agent pipeline](./docs/diagrams/02-agent-pipeline.png)

```mermaid
flowchart TB
  BRIEF[User brief + OSM parcels] --> COORD[Coordinator qwen-plus]
  COORD --> Z[Zoning agent]
  COORD --> T[Transport agent]
  COORD --> S[Sustainability agent]
  COORD --> E[Economic agent]
  Z --> MCP[MCP Zoning + Parcel]
  T --> MCP
  S --> MCP
  E --> MCP
  Z --> PROP[Shared-parcel proposals]
  T --> PROP
  S --> PROP
  E --> PROP
  PROP --> RULES[Rules engine conflicts]
  RULES --> NEG[Negotiate / vote / formula / council]
  NEG --> COMMIT[Commit plan]
  COMMIT --> SCORE[scorePlan + impact + PDF]
  COMMIT --> CIT[Citizen critiques]
  SCORE --> MAP[Map SSE volumetric layers]
```

### 3. Runtime data flow (request path)

End-to-end path of a commission: area select → Qwen + MCP → conflicts → SSE map → scores.

![Cityloom runtime data flow](./docs/diagrams/03-data-flow.png)

```mermaid
sequenceDiagram
  actor User
  participant FE as Frontend
  participant API as Backend API
  participant Redis as Redis
  participant MCP as MCP
  participant Qwen as Qwen Cloud
  participant OSM as Overpass
  User->>FE: Select area
  FE->>OSM: Fetch layers
  OSM-->>FE: GeoJSON
  User->>FE: Start commission
  FE->>API: POST session
  API->>Redis: save session
  API->>Qwen: Coordinator decompose
  Qwen-->>API: sub-goals
  API->>Qwen: Domain agents + tools
  API->>MCP: zoning / parcel RPC
  MCP-->>API: tool results
  Qwen-->>API: proposals
  API->>API: Conflicts + negotiate
  API->>Redis: update state
  API-->>FE: SSE map events
  API->>Qwen: Report + citizens
  API-->>FE: Scores + certificate
```

**Notes**

- **UI state:** `lib/negotiationUiStore.ts` (commission) vs `lib/cityStore.ts` (area / drawing).  
- **Conflicts:** volumetric additive blend (`useVolumetricConflictLayers`), not vertical explode stacks.  
- **Adjacency:** grid-accelerated `lib/geo/adjacency.ts`.  
- **Metrics:** site brief and `scorePlan` share derived / POI formulas; claims go through MCP + grounding.  
- **Archives:** finished plan stories in browser `localStorage` (≤20).  
- **Server sessions:** Redis write-through (`redisSessionStore`) behind `sessionManager`; in-memory if Redis is offline.  
- **Diagrams:** regenerate PNG sources under `docs/diagrams/*.mmd` if the stack changes.

---

## Project layout (high level)

```
app/                 # Next.js routes (map, plan story, API)
components/map/      # Map UI, panels, certificate, conflict layers
lib/agent/           # Rules, negotiation, grounding, cost
lib/geo/             # OSM fetch, cache, metrics, adjacency, sanitize
lib/benchmark/       # Scoring, impact pillars, harness export
lib/export/          # Plan PDF / poster compose
lib/server/          # sessionManager, redisSessionStore, negotiationRunner
lib/skills/          # Per-agent SKILL.md prompts
scripts/             # MCP servers, benchmark CLI, Qwen check
docker-compose.yml   # Production-style: Redis + MCP + app
docker-compose.dev.yml  # Local: Redis + MCP only (Next runs on host)
```

---

## Extensibility

- **New domain agent:** add `lib/skills/<role>-agent/SKILL.md` and register in the
  coordinator decompose roster (same proposal / vote contract).  
- **New constraint:** extend `Constraints` + rules-engine `conflict_type` — no new
  negotiation protocol required.

---

## Deployment (Alibaba Cloud)

**Public instance:** [http://cityloom.duckdns.org](http://cityloom.duckdns.org)
(DuckDNS → SAS public IP; Nginx reverse proxy to the app).

**Recommended host:** [Simple Application Server (SAS)](./docs/SIMPLE_APPLICATION_SERVER.md)
— subscription plan, Ubuntu + Docker + Nginx on ports 80/443. Full ECS also
works. LLM traffic uses **Qwen / DashScope** (`dashscope-intl.aliyuncs.com`)
from the server only.

| Doc | Purpose |
|-----|---------|
| [`docs/ALIBABA_CLOUD_PROOF.md`](./docs/ALIBABA_CLOUD_PROOF.md) | **Hackathon form link** — code proof of Alibaba services + APIs |
| [`docs/SIMPLE_APPLICATION_SERVER.md`](./docs/SIMPLE_APPLICATION_SERVER.md) | **Step-by-step SAS deploy** (Nginx, firewall, Docker) |
| [`DEPLOYMENT.md`](./DEPLOYMENT.md) | ECS-oriented deploy notes |
| [`DOCKER_DEPLOYMENT.md`](./DOCKER_DEPLOYMENT.md) | Full Docker / Compose pipeline |

Compose boots **Redis → MCP → app**. `GET /api/health` reports app + Redis.

---

## License

[MIT](./LICENSE) © 2026 Amanuel Abay. See also `NOTICE` for third-party notes
(OpenStreetMap data is © OSM contributors, ODbL).
