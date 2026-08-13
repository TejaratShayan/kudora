# Kubernetes

Plain manifests, applied with `kubectl apply -k .`. No Helm chart: this deploys
one API, one static web server and one migration job into one namespace, and a
chart would add a templating language between you and four files you can read.

```bash
# 1. Build and push. The web image bakes its API mode in — see apps/web/Dockerfile.
docker build -f apps/api/Dockerfile --target runtime -t $REGISTRY/kudora-api:$TAG .
docker build -f apps/api/Dockerfile --target migrate -t $REGISTRY/kudora-migrate:$TAG .
docker build -f apps/web/Dockerfile -t $REGISTRY/kudora-web:$TAG .
docker push $REGISTRY/kudora-api:$TAG
docker push $REGISTRY/kudora-migrate:$TAG
docker push $REGISTRY/kudora-web:$TAG

# 2. Create the secret. NOT from this repo — see secret.example.yaml.
kubectl -n kudora create secret generic kudora-secrets --from-env-file=./prod.env

# 3. Migrate, then deploy.
kubectl -n kudora apply -f migrate-job.yaml
kubectl -n kudora wait --for=condition=complete job/kudora-migrate --timeout=5m
kubectl -n kudora apply -k .
```

## What is where

| File | Holds |
|---|---|
| `namespace.yaml` | the namespace, and a default-deny NetworkPolicy |
| `configmap.yaml` | non-secret configuration — everything an operator may read |
| `secret.example.yaml` | the SHAPE of the secret, with no values in it |
| `migrate-job.yaml` | `prisma migrate deploy`, run once per release |
| `api-deployment.yaml` | the API, its probes, its resources |
| `web-deployment.yaml` | nginx serving the bundle, and proxying `/api` |
| `ingress.yaml` | TLS termination and the single public hostname |

## Three things that will bite if changed casually

**One origin.** The web pod proxies `/api` to the API Service rather than the
ingress routing them separately. The refresh cookie is `SameSite=Strict`; the
moment the API answers on a different origin, the browser stops sending it and
every session dies at the fifteen-minute mark with no error anybody can read.

**Migrations are a Job, not an init container.** An init container runs once per
pod, so three replicas race three migrations, and a crash-looping pod migrates on
every restart. The Job runs once per release and the rollout waits for it.

**`JOBS_ENABLED` on exactly one replica.** Claiming is race-free — the queue uses
`FOR UPDATE SKIP LOCKED` — so leaving it true everywhere is correct. It is set
false on the scaled deployment and true on a single-replica worker so the nightly
directory sync's logs live in one place.
