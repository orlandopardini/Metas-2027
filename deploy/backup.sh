#!/bin/sh
# Backup diário do banco: cópia consistente em $METAS_DADOS/backups (guarda 14 dias).
# Roda pelo cron do usuário (veja a seção "Servidor" do README).
set -eu
cd "$(dirname "$0")/.."
docker compose exec -T api node --disable-warning=ExperimentalWarning api/backup.mjs
