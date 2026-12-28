# Reverse Proxy Guide

By default, `oryven_web` binds only to `127.0.0.1:8080` (`${ORYVEN_BIND_ADDRESS:-127.0.0.1}:${ORYVEN_PORT:-8080}:80`) so you can safely terminate HTTPS in front of it with any reverse proxy.

## Required `.env` Settings Behind HTTPS

Before configuring your proxy, update `.env` to match your public domain:

```env
ORYVEN_BIND_ADDRESS=127.0.0.1
ORYVEN_PORT=8080
APP_URL=https://oryven.example.com
CORS_ORIGIN=https://oryven.example.com
# Leave empty in production (defaults to Secure=true when NODE_ENV=production)
SESSION_COOKIE_SECURE=
```

If you use OIDC/SSO, also update `OIDC_REDIRECT_URI=https://oryven.example.com/api/v1/auth/callback` (and register the same callback URL in your identity provider).

Apply `.env` changes:

```sh
docker compose -f docker-compose.prod.yml up -d
```

## Headers & WebSocket Requirements

`oryven_web` runs an internal Nginx server (`infrastructure/docker/nginx.conf`) that proxies `/api/`, `/api/v1/realtime/ws`, `/health`, and `/ready` to `oryven_api:3001`. Your outer reverse proxy should:

1. Forward `Host`, `X-Real-IP`, `X-Forwarded-For`, and `X-Forwarded-Proto` (`https`) so Oryven resolves real client IPs for rate limiting and audit logs.
2. Support **WebSocket upgrades** (`Upgrade` and `Connection "upgrade"`) on `/api/v1/realtime/ws` with a long read timeout (e.g. `3600s`) and buffering disabled.
3. Terminate TLS (HTTPS) with a valid certificate (required for `Secure` session cookies, PWA installation, and Web Push notifications).

---

## 1. Nginx

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    listen [::]:80;
    server_name oryven.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name oryven.example.com;

    ssl_certificate     /etc/letsencrypt/live/oryven.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/oryven.example.com/privkey.pem;

    client_max_body_size 25m;

    # Realtime WebSocket endpoint
    location = /api/v1/realtime/ws {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_buffering off;
    }

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Reload Nginx:

```sh
sudo nginx -t && sudo systemctl reload nginx
```

---

## 2. Caddy

Caddy automatically provisions Let's Encrypt TLS certificates, forwards `X-Forwarded-*` headers, and handles WebSocket upgrades out of the box.

```caddyfile
oryven.example.com {
    encode zstd gzip

    reverse_proxy 127.0.0.1:8080 {
        header_up X-Real-IP {remote_host}
    }
}
```

Reload Caddy:

```sh
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

---

## 3. Traefik (v3)

Attach `oryven_web` to your external Traefik Docker network (e.g. `proxy`) using a Compose override file (`docker-compose.override.yml`) so you never have to edit `docker-compose.prod.yml` on upgrades:

```yaml
services:
  oryven_web:
    networks:
      - oryven_internal
      - proxy
    labels:
      - "traefik.enable=true"
      - "traefik.docker.network=proxy"
      - "traefik.http.routers.oryven.rule=Host(`oryven.example.com`)"
      - "traefik.http.routers.oryven.entrypoints=websecure"
      - "traefik.http.routers.oryven.tls.certresolver=letsencrypt"
      - "traefik.http.services.oryven.loadbalancer.server.port=80"

networks:
  proxy:
    external: true
```

Traefik forwards `X-Forwarded-For`, `X-Forwarded-Proto`, and WebSocket `Upgrade` headers automatically. Start with:

```sh
docker compose -f docker-compose.prod.yml -f docker-compose.override.yml up -d
```

---

## 4. Nginx Proxy Manager (NPM)

1. In NPM, open **Hosts → Proxy Hosts → Add Proxy Host**.
2. **Details tab:**
   - **Domain Names:** `oryven.example.com`
   - **Scheme:** `http`
   - **Forward Hostname / IP:** `127.0.0.1` (if NPM uses host networking) or `oryven_web` (if NPM shares a Docker network with `oryven_web`, using Forward Port `80`)
   - **Forward Port:** `8080` (or `80` on a shared Docker network)
   - Enable **Block Common Exploits** and **Websockets Support** (required for `/api/v1/realtime/ws`).
3. **SSL tab:**
   - Select **Request a new SSL Certificate** (Let's Encrypt)
   - Enable **Force SSL** and **HTTP/2 Support**.

---

## Verifying Proxy & WebSocket Setup

```sh
curl -fsS https://oryven.example.com/health
curl -fsS https://oryven.example.com/ready
```

Open `https://oryven.example.com` in your browser, open **DevTools → Network → WS**, and confirm `/api/v1/realtime/ws` connects with HTTP `101 Switching Protocols` once signed in.
