# Alibaba Cloud deployment proof (Cityloom)

This file is the **submission-facing proof** that Cityloom’s backend uses
**Alibaba Cloud services and APIs**. Paste a link to this file (or to a
specific code path below) in the hackathon form field:

> *URL to your code file showing proof of Alibaba Cloud Deployment*

---

## What judges are looking for

| Requirement | How Cityloom meets it |
|-------------|------------------------|
| Backend on Alibaba Cloud | Docker stack on **Simple Application Server** (or ECS) — public IP |
| Use of Alibaba Cloud **APIs** | Server-side **Qwen / Model Studio (DashScope)** OpenAI-compatible API |
| Evidence in the **code repo** | This doc + source files linked below (public GitHub) |
| Demo is video-only | Deploy once; record SAS console + public IP + `/api/health`; link this file |

**Live URL:** [http://cityloom.duckdns.org](http://cityloom.duckdns.org)  
**Health:** [http://cityloom.duckdns.org/api/health](http://cityloom.duckdns.org/api/health)

**Primary deploy path (subscription SAS):**  
[SIMPLE_APPLICATION_SERVER.md](./SIMPLE_APPLICATION_SERVER.md) — Ubuntu system image, Docker, Nginx.

---

## Alibaba Cloud services used

### 1. Simple Application Server (runtime) — recommended

- Hosts Docker Compose: Cityloom (Next.js), Redis, MCP zoning, MCP parcel  
- Nginx reverse proxy on port **80** (SAS firewall defaults: 22 / 80 / 443)  
- Verify: `curl http://<PUBLIC_IP>/api/health` → `"status":"ok"`
