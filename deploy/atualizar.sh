#!/bin/sh
# Atualiza o site no servidor quando a branch main do GitHub muda.
# Roda pelo cron do usuário a cada 5 minutos (veja a seção "Servidor" do README).
# Se o build falhar, o container antigo continua no ar e a próxima rodada tenta de novo.
set -eu

main() {
  cd "$(dirname "$0")/.."
  exec 9>/tmp/metas-atualizar.lock
  flock -n 9 || exit 0

  git fetch -q origin main
  alvo=$(git rev-parse origin/main)
  [ "$alvo" = "$(cat .ultimo-deploy 2>/dev/null || true)" ] && exit 0

  echo "$(date -Is) publicando $(git rev-parse --short "$alvo")"
  git reset -q --hard "$alvo"
  # A pasta do banco precisa existir antes: se o Docker a criar, ela fica do root
  # e a API (usuário 1000) não consegue gravar.
  dados=$(sed -n 's/^METAS_DADOS=//p' .env 2>/dev/null | tail -1)
  # Também a fecha para outros usuários do servidor (o banco tem os hashes das senhas).
  [ -n "$dados" ] && mkdir -p "$dados" && chmod 700 "$dados"
  docker compose up -d --build --remove-orphans
  docker image prune -f --filter label=br.com.orlandotron.app=metas >/dev/null
  echo "$alvo" > .ultimo-deploy
  echo "$(date -Is) ok"
}

# Tudo dentro de main(): o shell lê a função inteira antes de executar,
# então o git reset pode trocar este arquivo sem atrapalhar a rodada atual.
main "$@"
exit
