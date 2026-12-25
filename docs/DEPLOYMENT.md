# Deployment

From one laptop to a small production cluster, in three stages. Each stage keeps the same images and
the same configuration (environment variables), so moving up a stage changes *where* things run, not
*how* the code behaves.

| Stage | Where | Status | For |
|---|---|---|---|
| 1. Docker Compose | One machine (laptop or VM) | ✅ Running and verified on the development laptop | Demos, development, a single team |
| 2. Compose on a cloud VM | One cloud VM, optionally with a GPU | 📋 Steps below, not yet run | A shared demo with a public URL |
| 3. Kubernetes (k3s) | One or more VMs | 📋 Steps and manifests below, not yet run on a cluster | Many users, autoscaling, zero-downtime updates |

Stages 2 and 3 are written from the same configuration that runs in stage 1, but they have not been
executed end to end. Treat them as a careful plan, and verify each step as you go.

> **Before any shared deployment:** the app has no authentication yet (risk R1 in
> [ARCHITECTURE.md](ARCHITECTURE.md)). Anyone who can reach it can read every notebook. Stages 2 and 3
> below put it behind an authenticating proxy. Do not skip that step.

---

## Stage 1: Docker Compose on one machine

See the [README quick start](../README.md#quick-start-docker). What runs:

| Service | Image | Port (host) | Notes |
|---|---|---|---|
| `web` | `groundwork-web` (Next.js standalone) | 3000 | Static UI; talks to the API from the browser |
| `api` | `groundwork-backend` | 8010 | FastAPI; `/api/health`, `/docs`, `/metrics` |
| `worker` | `groundwork-backend` | (9101 metrics, internal) | Ingestion; scale with `--scale worker=N` |
| `postgres` | `postgres:17-alpine` | internal | Metadata, query log, job queue |
| `qdrant` | `qdrant/qdrant:v1.21.0` | 127.0.0.1:6333 | Vectors |
| `models` | `groundwork-backend` | none | One-shot: fills model caches, then exits |
| Profiles | Prometheus, Grafana, Langfuse stack, Ollama | 9090, 3001, 3100 | Optional |

The models (generator, embedder, Llama Guard, judge) are served by **Ollama on the host** and reached at
`host.docker.internal:11434`. On a laptop this avoids a second multi-gigabyte copy of the models
inside Docker's VM. On Linux or GPU servers use the `ollama` profile, or point `OLLAMA_URL` at a vLLM
server (stage 2).

**Laptop resource limits.** Docker's VM is capped in `%UserProfile%\.wslconfig` (here: 6 GB RAM, 4 GB
swap). Each service also has a memory limit in `compose.yaml`; the worker's 4 GB is sized for Docling's
layout model while it parses a PDF.

**Upgrades.** `docker compose build && docker compose up -d` replaces containers one by one. The data
lives in named volumes (`data`, `pgdata`, `qdrant`), which survive rebuilds. `docker compose down -v`
deletes them.

**Backups.** `docker compose exec postgres pg_dump -U groundwork groundwork > backup.sql` for metadata,
and Qdrant's snapshot API (`POST /collections/{name}/snapshots`) for vectors. The uploaded files are
in the `data` volume.

---

## Stage 2: Compose on a cloud VM

The simplest shared deployment: the same `compose.yaml` on one VM, behind HTTPS and a login.

### 2.1 Choose the VM

| Option | Good for | Model serving |
|---|---|---|
| CPU VM, 8 vCPU / 16–32 GB RAM | A demo for a few people | Ollama in the `ollama` profile. Expect answers in tens of seconds, as on the laptop |
| GPU VM, one 24 GB GPU (e.g. NVIDIA L4 or A10) | Real concurrency | vLLM serves the generator; answers in a few seconds |

Any provider works (a hyperscaler, or a GPU marketplace such as RunPod, Lambda or Vast.ai). Prices
change often, so compare current hourly rates and stop the VM when it is idle. GPU VMs are billed
while running, even when no one is using them.

### 2.2 Prepare the VM (Ubuntu 24.04)

```bash
# Docker Engine and the Compose plugin (official convenience script; read it first if you prefer)
curl -fsSL https://get.docker.com -o get-docker.sh && sudo sh get-docker.sh
sudo usermod -aG docker $USER && newgrp docker

# GPU VMs only: NVIDIA driver + container toolkit, so containers can use the GPU
#   https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html
nvidia-smi    # must list the GPU before you continue

# Firewall: only SSH and HTTPS from outside
sudo ufw allow OpenSSH && sudo ufw allow 443/tcp && sudo ufw enable
```

### 2.3 Deploy

```bash
git clone <your fork of this repository> groundwork && cd groundwork
cp .env.example .env && nano .env     # replace every CHANGEME with a long random value
python3 scripts/download_corpus.py    # or upload your own documents later through the UI
```

Set in `.env`:

```bash
PUBLIC_WEB_URL=https://groundwork.example.com
PUBLIC_API_URL=https://groundwork.example.com     # the proxy below routes /api to the api service
OLLAMA_URL=http://ollama:11434                    # CPU VM with the ollama profile
```

CPU VM:

```bash
docker compose --profile ollama up -d --build
docker compose run --rm api seed
```

GPU VM with vLLM instead of Ollama: run one vLLM container per model (generator and embedder) on the
GPU and point the backend at them. vLLM exposes the same OpenAI-compatible API the backend already
uses, so only URLs and model names change:

```bash
GW_LLM_BASE_URL=http://vllm-llm:8000/v1
GW_LLM_MODEL=<the Hugging Face id of the generator, e.g. the Qwen3.5 4B instruct model>
GW_EMBED_BASE_URL=http://vllm-embed:8000/v1
```

Check the vLLM documentation for the current flags of `vllm serve` for generation and for embedding
(pooling) models, and the model card for the exact Hugging Face id. Llama Guard can stay on Ollama.
Re-run the retrieval eval after changing the embedder: a different model means a new index (see
"index version" in the architecture doc).

### 2.4 HTTPS and login in front

Put a reverse proxy with automatic TLS in front, and an authenticating proxy before the app. One
option is Caddy and [OAuth2 Proxy](https://oauth2-proxy.github.io/oauth2-proxy/) with your identity
provider (Google Workspace, GitHub, Entra ID, Keycloak):

```
https://groundwork.example.com
   └─ Caddy (TLS, :443)
        └─ oauth2-proxy (login; only allowed emails or domains)
             ├─ /api/*  → api:8000     (flush immediately: Server-Sent Events must not be buffered)
             └─ /*      → web:3000
```

Two settings matter for streaming answers: response buffering must be off for `/api` (Caddy:
`flush_interval -1`), and read timeouts must exceed the slowest answer (180 s on a CPU host).

Remove the host port mappings for `api`, `web`, `qdrant` and the observability tools from
`compose.yaml` (or bind them to `127.0.0.1`) so that only the proxy is reachable from outside.

---

## Stage 3: Kubernetes with k3s

[k3s](https://k3s.io) is a small, certified Kubernetes distribution: one binary, suitable for a single
VM or a few. It ships with Traefik (ingress) and a local-path storage provisioner.

### 3.1 Target layout

```mermaid
flowchart TB
    subgraph k8s["k3s cluster"]
        ing["Ingress (Traefik) + oauth2-proxy"] --> web["web<br/>Deployment + HPA"]
        ing --> api["api<br/>Deployment + HPA"]
        api --> pg[("postgres<br/>StatefulSet")]
        api --> qd[("qdrant<br/>StatefulSet")]
        wk["worker<br/>Deployment, scaled on queue depth"] --> pg
        wk --> qd
        api --> llm["vLLM generator<br/>GPU node"]
        api --> emb["vLLM embedder"]
        wk --> emb
        cron["drift CronJob (daily)"] --> pg
        prom["Prometheus + Grafana"] -.scrape.-> api
        prom -.scrape.-> wk
    end
```

### 3.2 Install k3s

```bash
curl -sfL https://get.k3s.io | sh -          # server node
sudo k3s kubectl get nodes                  # Ready
# Extra nodes: on the server, read /var/lib/rancher/k3s/server/node-token, then on each new node:
#   curl -sfL https://get.k3s.io | K3S_URL=https://<server-ip>:6443 K3S_TOKEN=<token> sh -
```

For a GPU node, install the NVIDIA driver and container toolkit, then the
[NVIDIA device plugin](https://github.com/NVIDIA/k8s-device-plugin) so pods can request
`nvidia.com/gpu: 1`.

### 3.3 Images

Build and push both images to a registry the cluster can pull from (GitHub Container Registry works):

```bash
docker build -t ghcr.io/<you>/groundwork-backend:1.0.0 backend
docker build -t ghcr.io/<you>/groundwork-web:1.0.0 \
  --build-arg NEXT_PUBLIC_API_URL=https://groundwork.example.com frontend
docker push ghcr.io/<you>/groundwork-backend:1.0.0 && docker push ghcr.io/<you>/groundwork-web:1.0.0
```

Use immutable version tags, never `latest`, so that every pod runs the same code and rollbacks are exact.

### 3.4 Configuration and secrets

```bash
kubectl create namespace groundwork
kubectl -n groundwork create secret generic groundwork-secrets \
  --from-literal=POSTGRES_PASSWORD="$(openssl rand -hex 24)"
```

Non-secret settings go in a ConfigMap with the same `GW_*` variables as `compose.yaml`
(`GW_DATABASE_URL`, `GW_QDRANT_URL`, `GW_LLM_BASE_URL`, `GW_WORKER_EMBEDDED=false`, ...).

### 3.5 Workloads

The essential manifest for the API (the worker and web follow the same pattern):

```yaml
apiVersion: apps/v1
kind: Deployment
metadata: { name: api, namespace: groundwork }
spec:
  replicas: 2
  selector: { matchLabels: { app: api } }
  strategy: { rollingUpdate: { maxUnavailable: 0, maxSurge: 1 } }   # zero-downtime rollouts
  template:
    metadata:
      labels: { app: api }
      annotations: { prometheus.io/scrape: "true", prometheus.io/port: "8000" }
    spec:
      containers:
        - name: api
          image: ghcr.io/<you>/groundwork-backend:1.0.0
          args: ["serve", "--host", "0.0.0.0", "--port", "8000"]
          envFrom:
            - configMapRef: { name: groundwork-config }
            - secretRef: { name: groundwork-secrets }
          ports: [{ containerPort: 8000 }]
          resources:
            requests: { cpu: "1", memory: 2Gi }
            limits: { memory: 3Gi }
          readinessProbe: { httpGet: { path: /api/health, port: 8000 }, periodSeconds: 10 }
          livenessProbe: { httpGet: { path: /api/health, port: 8000 }, initialDelaySeconds: 60, periodSeconds: 30 }
          volumeMounts: [{ name: models, mountPath: /models }]
      volumes:
        - name: models
          persistentVolumeClaim: { claimName: model-cache }   # filled once by a Job running scripts/download_models.py
---
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata: { name: api, namespace: groundwork }
spec:
  scaleTargetRef: { apiVersion: apps/v1, kind: Deployment, name: api }
  minReplicas: 2
  maxReplicas: 8
  metrics:
    - type: Resource
      resource: { name: cpu, target: { type: Utilization, averageUtilization: 70 } }
```

Notes:

- **Readiness vs liveness.** `/api/health` also checks the model servers. If the LLM is down you want
  pods *not ready* (no traffic), not *restarted* in a loop, so in production give liveness a cheaper
  endpoint or a generous threshold.
- **Shared files.** Uploads and parsed text live in `GW_DATA_DIR`. With several api and worker pods this
  must be shared storage (a ReadWriteMany volume such as NFS or Longhorn) or, better, object storage.
  Moving uploads to S3-compatible storage (e.g. MinIO) is listed as follow-up work in SCALING.md.
- **Workers** scale on queue depth, not CPU: see [SCALING.md](SCALING.md) for a KEDA example on the
  `ingest_queue_depth` metric.
- **Postgres and Qdrant.** For a small cluster, StatefulSets with persistent volumes (or the official
  Qdrant Helm chart) are fine. For real production prefer a managed Postgres, and Qdrant with replicas.
- **Drift job.** A CronJob running `groundwork drift` once a day writes the report the Monitoring page
  and the `QueryDrift` alert read.
- **Schema changes.** Tables are created with `create_all`; adopt Alembic migrations before the first
  production schema change (risk R3).

### 3.6 Ingress

Route `/api` to the api Service and everything else to web, with TLS from cert-manager, and an
oauth2-proxy in front (Traefik ForwardAuth middleware). As in stage 2, turn off buffering for `/api`
and raise read timeouts for streamed answers.

### 3.7 Releasing safely

1. CI (`.github/workflows/ci.yml`) lints, tests, builds both images and smoke-tests the backend image.
2. Run the small eval suite against the release candidate (`groundwork eval e2e --dataset
   golden_small_v1 ...`) and compare with the last release. Block the release on a clear regression in
   accuracy, refusal behaviour or attack success.
3. Tag the release, push images with that tag, then update the Deployment image. Rolling updates with
   `maxUnavailable: 0` keep answers flowing.
4. Watch the Monitoring page and Grafana for the first hour: abstention rate, p95 latency, grounding,
   guard triggers. `kubectl rollout undo deployment/api` rolls back.

Changing the **embedding model** is different from a code release: it needs a new vector collection.
The store already names collections by model and dimension and points an alias at the live one, so
re-index into the new collection, evaluate, then switch the alias.
