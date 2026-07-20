# Deploy Cityloom on Alibaba Cloud Simple Application Server (SAS)

End-to-end guide for hosting Cityloom on **Simple Application Server** — the
lightweight, **subscription-only** Alibaba Cloud product (fixed monthly plan,
public IP, built-in firewall). Based on [Alibaba Cloud SAS documentation](https://www.alibabacloud.com/help/en/simple-application-server/).

| Doc | Use |
|-----|-----|
| **This file** | How to deploy Cityloom on SAS |
| [`ALIBABA_CLOUD_PROOF.md`](./ALIBABA_CLOUD_PROOF.md) | Hackathon **form** link (code proof) |

---

## 0. What SAS is (and is not)

From Alibaba’s [SAS vs ECS comparison](https://www.alibabacloud.com/help/en/simple-application-server/product-overview/comparison-between-simple-application-server-and-ecs):

| | Simple Application Server (SAS) | ECS |
|---|--------------------------------|-----|
| **Billing** | **Subscription plans only** (fixed monthly price) | Subscription, pay-as-you-go, spot |
| **Network** | Public IP at create (cannot change); **built-in firewall** | Full VPC / security groups / EIP |
| **Audience** | Solo devs, light apps, demos, learning | Production at scale |
| **Stop to save money?** | **No** — you paid for the month; powering off does not refund the plan | PAYG can stop billing for compute hours |

Your **~$32/month plan + $39 coupon** fits SAS well: leave it running for the
month, use it for the demo video and any judging window, then let the
subscription expire (or release the server when you no longer need it).

**Still Alibaba Cloud** — valid for the hackathon “deployed on Alibaba Cloud”
requirement. Code proof of Alibaba **APIs** remains Qwen/DashScope in
`lib/llm/serverClient.ts`.

---

## 1. Reverse proxy: use Nginx (recommended for this project)

Per official [firewall docs](https://www.alibabacloud.com/help/en/simple-application-server/user-guide/manage-the-firewall-of-a-server):

> On **Linux** SAS instances, the firewall **defaults to allowing TCP 22, 80, and 443**.  
> **All other ports are closed** until you add a rule.

So the public internet can hit **80/443** out of the box — not port **3000**.

| Approach | Public URL | Notes |
|----------|------------|--------|
| **Nginx on 80 → app on `127.0.0.1:3000`** | `http://<PUBLIC_IP>/` | **Use this** (safe default) |
| Docker maps host `80:3000` only | `http://<PUBLIC_IP>/` | Works, no SSE tuning |
| App only on 3000 | `http://IP:3000` | Must open firewall 3000 — avoid |

**Why Nginx for Cityloom**

- Uses SAS default open port **80**  
- App, Redis, MCP stay off the public interface  
- Long **SSE** negotiation streams need high `proxy_read_timeout` +
  `proxy_buffering off` (configured below)  
- Path to HTTPS on **443** later if you add a domain  

**Do not** open Redis (`6379`) or MCP (`3101`/`3102`) on the SAS firewall.

---

## 2. Create the SAS instance

Official flow: [Create a simple application server](https://www.alibabacloud.com/help/en/simple-application-server/user-guide/create-a-server).

### 2.1 Which image? (important)

SAS offers two families of images:

| Type | Examples | Use for Cityloom? |
|------|----------|-------------------|
| **System Image** | Ubuntu 22.04 / 24.04, Debian, CentOS Stream, Alibaba Cloud Linux | **Yes — pick this** |
| **Application Image** | WordPress, LAMP, LNMP, Node.js, Docker CE, OpenClaw/Moltbot, Plesk, etc. | **No** (see below) |

**Choose: System Image → Ubuntu 22.04 LTS** (or 24.04 if listed).

**Why not Application Images?**

- They pre-install **someone else’s stack** (Apache/MySQL/WordPress, Node app
  managers, OpenClaw, etc.) that fights Docker Compose.
- Ports **80/443** may already be claimed by a bundled web server.
- “Docker CE” application images vary by region and still leave you configuring
  Compose yourself — a clean Ubuntu + official Docker install is more reliable.
- Cityloom is a **custom multi-container app** (Next.js + Redis + 2 MCP
  servers + Nginx). You want a blank OS, not a one-click blog.

If you already created an Application Image by mistake: either **reset the OS**
to Ubuntu system image (destroys disk data) or create a new server with the
right image.

### 2.2 Create steps

1. Console: search **Simple Application Server** → [Servers](https://swas.console.alibabacloud.com/servers/).  
2. **Create Server**.  
3. **Image type:** **System Image** (not Application Image).  
4. **OS:** **Ubuntu 22.04** (preferred) or Ubuntu 24.04.  
5. **Region:** Prefer **Singapore** (or SE Asia) if judges are outside the
   Chinese mainland.  
6. **Plan:** **4 vCPU / 8 GB RAM / ~200 Mbps** is excellent for Cityloom —
   enough to `docker compose build` on the server and run all four containers
   + Nginx comfortably.  
7. Set/reset **root password** or SSH key: [manage password](https://www.alibabacloud.com/help/en/simple-application-server/user-guide/manage-the-password-of-a-server).  
8. After create, copy the **public IP** from the server card.

### Firewall (critical)

1. Open the server → **Firewall** tab.  
2. Confirm **default rules** exist and are enabled:  
   - **SSH** TCP **22**  
   - **HTTP** TCP **80**  
   - **HTTPS** TCP **443**  
3. **Do not** open 6379 / 3101 / 3102.  
4. Only add custom **3000** if you insist on Option C (not recommended).

Docs: [Manage the firewall](https://www.alibabacloud.com/help/en/simple-application-server/user-guide/manage-the-firewall-of-a-server).

> Default HTTP 80 is described as the port used for website services such as
> IIS, Apache, and **NGINX** — i.e. Alibaba expects web apps on 80/443.

---

## 3. Connect over SSH

[Connect to a Linux server](https://www.alibabacloud.com/help/en/simple-application-server/user-guide/connect-to-linux-server-remotely):

```bash
ssh root@<PUBLIC_IP>
# or: ssh ubuntu@<PUBLIC_IP>  then: sudo -i
```

You can also use **Remote Logon** / web terminal in the SAS console.

---

## 4. Install Docker + Compose

```bash
apt-get update -y
apt-get install -y ca-certificates curl git ufw

# Official Docker install (includes compose plugin on modern installs)
curl -fsSL https://get.docker.com | sh
systemctl enable --now docker

# If compose plugin missing:
apt-get install -y docker-compose-plugin

docker --version
docker compose version
```

### OS firewall vs SAS firewall

Alibaba distinguishes:

- **SAS console firewall** — inbound from the internet (what judges hit).  
- **OS firewall** (`ufw` / `iptables`) — inside the VM.

If `ufw` is active, allow SSH and HTTP:

```bash
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
ufw status
```

If you never enabled `ufw`, the SAS console firewall alone is enough.

---

## 5. Put Cityloom on the server

```bash
mkdir -p /opt
cd /opt
git clone https://github.com/<YOU>/<CITYLOOM-REPO>.git cityloom
cd /opt/cityloom
```

Or from your laptop:

```bash
rsync -avz --exclude node_modules --exclude .next --exclude .git \
  ./ root@<PUBLIC_IP>:/opt/cityloom/
```

---

## 6. Environment file

```bash
cd /opt/cityloom
cp .env.example .env.local
nano .env.local
```

Minimum:

```bash
QWEN_API_KEY=sk-...                 # Model Studio / DashScope — separate from SAS coupon
QWEN_PLAN=payg
# QWEN_BASE_URL=https://dashscope-intl.aliyuncs.com/compatible-mode/v1

DOMAIN_MODEL=qwen-turbo
COORDINATOR_MODEL=qwen-plus
CITIZEN_MODEL=qwen-turbo

# Compose injects this for the app service; keep for clarity:
REDIS_URL=redis://redis:6379

NODE_ENV=production
```

Never commit `.env.local`. Never open DashScope keys in the browser.

---

## 7. Run the stack (Docker + Nginx) — preferred path

Your plan (**4 vCPU / 8 GB / 200 Mbps**) is enough to build and run everything
on the server. No need to build on a laptop unless you prefer to.

Cityloom’s `docker-compose.yml` starts four services:

| Service | Role | Public? |
|---------|------|---------|
| `redis` | Session store | **No** (Docker network only) |
| `mcp-zoning` | Zoning MCP | **No** |
| `mcp-parcel` | Parcel MCP | **No** |
| `cityloom` | Next.js app | Only via Nginx on **80** |

### 7.1 Bind the app to localhost only

Edit `docker-compose.yml` under the `cityloom` service so the app is **not**
on the public interface:

```yaml
    ports:
      - "127.0.0.1:3000:3000"   # was "3000:3000" — do not use host 80 here
```

Leave `redis` / MCP ports as in the file (published for local debug is fine on
a private bind, but prefer **no** host publish for MCP/Redis in production).
If compose currently has `ports: - "6379:6379"` on Redis, either remove that
publish line or change to `"127.0.0.1:6379:6379"` so Redis is not world-open
if you ever open firewall rules by mistake.

### 7.2 Build and start containers

```bash
cd /opt/cityloom
docker compose up --build -d
docker compose ps
docker compose logs -f cityloom
# Ctrl+C to detach from logs once healthy
```

Confirm app locally:

```bash
curl -sS http://127.0.0.1:3000/api/health
```

### 7.3 Install and configure Nginx

```bash
apt-get install -y nginx
```

Create `/etc/nginx/sites-available/cityloom`:

```nginx
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;

    client_max_body_size 25m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "";

        # Cityloom negotiation SSE / long API routes
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_connect_timeout 60s;
        proxy_buffering off;
        proxy_cache off;
        chunked_transfer_encoding on;
    }
}
```

Enable it and disable the default site:

```bash
ln -sf /etc/nginx/sites-available/cityloom /etc/nginx/sites-enabled/cityloom
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable --now nginx
systemctl reload nginx
```

### 7.4 Public URL

```text
http://<PUBLIC_IP>/
http://<PUBLIC_IP>/api/health
```

No `:3000` in the browser.

### 7.5 Optional: HTTPS later

If you bind a domain in SAS ([domain docs](https://www.alibabacloud.com/help/en/simple-application-server/user-guide/register-and-resolve-domain-names))
and open **443** (default), use certbot + nginx. Not required for a video demo
on the bare public IP.

---

## 8. Verify (before recording)

### On the server

```bash
docker compose -f /opt/cityloom/docker-compose.yml ps
curl -sS http://127.0.0.1:3000/api/health
# with proxy/port 80:
curl -sS http://127.0.0.1/api/health
ss -lntp | grep -E ':80|:3000'
```

### From your laptop

```bash
curl -sS http://<PUBLIC_IP>/api/health
# expect something like:
# { "status": "ok", "service": "cityloom", "redis": { "ok": true, ... } }
```

Alibaba’s own connectivity check pattern:

```bash
telnet <PUBLIC_IP> 80
```

([Firewall FAQ](https://www.alibabacloud.com/help/en/simple-application-server/user-guide/manage-the-firewall-of-a-server) — “check port connectivity”.)

Browser: `http://<PUBLIC_IP>/` → quick-pick → short commission.

---

## 9. Low RAM: build on laptop, run on SAS

If `docker compose build` is killed (OOM) on a small plan:

```bash
# On your laptop (project root)
docker compose build
docker save \
  cityloom:latest \
  cityloom-mcp-zoning:latest \
  cityloom-mcp-parcel:latest \
  redis:7-alpine \
  | gzip > cityloom-images.tgz

scp cityloom-images.tgz root@<PUBLIC_IP>:/opt/
scp -r .env.local docker-compose.yml root@<PUBLIC_IP>:/opt/cityloom/   # adjust paths

# On SAS
cd /opt && gunzip -c cityloom-images.tgz | docker load
cd /opt/cityloom
# Ensure ports match Option A or B above
docker compose up -d    # no --build
```

---

## 10. Ops for a month-long subscription

You cannot “stop billing” mid-month on SAS. Still:

| Do | Why |
|----|-----|
| Keep containers running with `restart: unless-stopped` | Survive reboots |
| Monitor CPU/memory in SAS console | [Server monitoring](https://www.alibabacloud.com/help/en/simple-application-server/user-guide/view-instance-monitoring-information) |
| Snapshot before big changes | [Snapshots](https://www.alibabacloud.com/help/en/simple-application-server/user-guide/manage-snapshots) |
| Watch **traffic quota** | Plan includes a traffic allotment; excess is pay-as-you-go |
| Don’t expose Redis/MCP | Reduces attack surface on a public IP all month |
| Optional: `CITYLOOM_CHEAP_MODE=1` for idle practice | Saves **Qwen** cost (separate from SAS) |

Restart after reboot:

```bash
cd /opt/cityloom && docker compose up -d
# if using Caddy/Nginx:
systemctl start caddy   # or nginx
```

Optional systemd unit to bring Compose up on boot:

```ini
# /etc/systemd/system/cityloom.service
[Unit]
Description=Cityloom Docker Compose
Requires=docker.service
After=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
WorkingDirectory=/opt/cityloom
ExecStart=/usr/bin/docker compose up -d
ExecStop=/usr/bin/docker compose down
TimeoutStartSec=0

[Install]
WantedBy=multi-user.target
```

```bash
systemctl daemon-reload
systemctl enable --now cityloom.service
```

---

## 11. Hackathon proof (video + form)

### Video (30–60 s)

1. SAS console: server **Running**, region, **public IP**.  
2. Firewall tab: **80** (and 22/443) enabled.  
3. Browser: `http://<PUBLIC_IP>/` (not localhost).  
4. Terminal: `curl http://<PUBLIC_IP>/api/health`.  

### Form field (code file URL)

```text
https://github.com/<YOU>/<REPO>/blob/main/docs/ALIBABA_CLOUD_PROOF.md
```

Also valid: `lib/llm/serverClient.ts` (DashScope endpoints).

---

## 12. Troubleshooting

| Symptom | Check |
|---------|--------|
| Timeout from laptop | SAS **Firewall** allows 80; app listening on 80 (or proxy); `ufw` not blocking |
| Connection refused on 3000 | Port 3000 closed by default — use 80 or add a firewall rule |
| `curl` OK on server, fails remotely | SAS firewall / wrong public IP |
| Redis `ok: false` in health | `docker compose logs redis`; app still runs in-memory |
| Agents 401/403 | `QWEN_API_KEY` + `QWEN_PLAN=payg` + DashScope intl URL (not SAS issue) |
| Build OOM | Laptop build + `docker load` (section 9) |
| SSE cuts off mid-negotiation | Nginx buffering/timeouts (section 7 B′) |
| High latency | Region far from you/judges; expected on some international paths |

---

## 13. Security checklist (public IP for a month)

- [ ] Only **22 / 80 / 443** open in SAS firewall  
- [ ] Strong root/SSH password or **key-only** SSH  
- [ ] No Redis/MCP ports published to `0.0.0.0`  
- [ ] `.env.local` permissions: `chmod 600 .env.local`  
- [ ] App keys only in env, never in git  
- [ ] Optional later: domain + HTTPS on 443 (Caddy automatic HTTPS)

---

## 14. Official references

| Topic | Link |
|-------|------|
| SAS product features | https://www.alibabacloud.com/help/en/simple-application-server/product-overview/product-function-node-swas-1 |
| SAS vs ECS | https://www.alibabacloud.com/help/en/simple-application-server/product-overview/comparison-between-simple-application-server-and-ecs |
| Create server | https://www.alibabacloud.com/help/en/simple-application-server/user-guide/create-a-server |
| Firewall (default 22/80/443) | https://www.alibabacloud.com/help/en/simple-application-server/user-guide/manage-the-firewall-of-a-server |
| Connect Linux | https://www.alibabacloud.com/help/en/simple-application-server/user-guide/connect-to-linux-server-remotely |
| Monitoring | https://www.alibabacloud.com/help/en/simple-application-server/user-guide/view-instance-monitoring-information |
| Domain bind (optional) | https://www.alibabacloud.com/help/en/simple-application-server/user-guide/register-and-resolve-domain-names |

---

## Quick path (4c / 8GB + Nginx)

```bash
# 0) SAS create: System Image → Ubuntu 22.04 (NOT Application Image)
#    Plan: 4 vCPU / 8 GB / 200 Mbps · firewall defaults 22/80/443

ssh root@<PUBLIC_IP>

curl -fsSL https://get.docker.com | sh && systemctl enable --now docker
apt-get update && apt-get install -y nginx git

git clone https://github.com/<YOU>/<REPO>.git /opt/cityloom
cd /opt/cityloom && cp .env.example .env.local
# nano .env.local  → set QWEN_API_KEY
# edit compose: cityloom ports → "127.0.0.1:3000:3000"

docker compose up --build -d

# Nginx site as in §7.3, then:
nginx -t && systemctl reload nginx

curl -sS http://127.0.0.1/api/health
# laptop: curl -sS http://<PUBLIC_IP>/api/health
```

You’re done when the **public IP** serves Cityloom and `/api/health` returns
`"status":"ok"`.
