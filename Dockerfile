# syntax=docker/dockerfile:1

# Etapa 1: compila o catálogo Universal LPC no commit fixado em deploy/lpc-ref.txt.
# Fica no cache do Docker enquanto esse arquivo não mudar; atualizações do app não a refazem.
FROM node:24-trixie-slim AS lpc
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git rsync \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /lpc
COPY deploy/lpc-ref.txt /tmp/lpc-ref.txt
RUN git init -q . \
 && git fetch -q --depth 1 \
      https://github.com/LiberatedPixelCup/Universal-LPC-Spritesheet-Character-Generator.git \
      "$(tr -d '[:space:]' < /tmp/lpc-ref.txt)" \
 && git checkout -q FETCH_HEAD \
 && npm ci --ignore-scripts --no-audit --no-fund \
 && npm run build \
 && mkdir -p /out \
 && cp -R dist /out/dist \
 && cp CREDITS.csv LICENSE /out/ \
 && for f in item-metadata.js layers-metadata.js index-metadata.js palette-metadata.js; do \
      test -s "/out/dist/$f" || { echo "Faltou dist/$f" >&2; exit 1; }; \
    done \
 && test -d /out/dist/spritesheets

# Etapa 2: nginx servindo o app e o catálogo.
FROM nginx:1.30-alpine
LABEL br.com.orlandotron.app="metas"
RUN rm -rf /usr/share/nginx/html/*
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/seguranca.conf /etc/nginx/snippets/seguranca.conf
# Camada grande (catálogo e créditos) antes da pequena (app), para reaproveitar o cache.
COPY --from=lpc /out /usr/share/nginx/html/lpc-generator
COPY fonts/ /usr/share/nginx/html/fonts/
COPY index.html tokens.css styles.css character.css \
     app.js app-core.mjs api-client.mjs lpc-asset-store.js lpc-universal.js avatar-renderer.js \
     /usr/share/nginx/html/
