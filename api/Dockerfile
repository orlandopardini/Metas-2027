# syntax=docker/dockerfile:1
# API do Master-Prime: Node.js sem dependências externas, banco SQLite em /dados.
FROM node:24-trixie-slim
LABEL br.com.orlandotron.app="metas"
ENV NODE_ENV=production
WORKDIR /app
# Mesmo layout do repositório: api/ importa ../app-core.mjs.
COPY app-core.mjs ./
COPY api/ ./api/
RUN rm -rf api/test api/dev.mjs api/Dockerfile
# Usuário sem privilégios (uid 1000), dono da pasta de dados no servidor.
USER node
EXPOSE 3000
CMD ["node", "--disable-warning=ExperimentalWarning", "api/server.mjs"]
