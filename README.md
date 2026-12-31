# Master-Prime 2027

Transforme metas do ano em missões de RPG, acompanhe sua evolução e dispute o ranking com os amigos.
No ar em **https://metas.orlandotron.com.br**.

## Como funciona

- **Contas no servidor.** Cadastro aberto; senha guardada com hash scrypt (nunca em texto puro); login por cookie de sessão `HttpOnly`/`Secure`, válido por 30 dias.
- **Banco SQLite** no servidor, com backup diário.
- **Ranking:** o placar de todos (nível, XP, missões concluídas, medalhas e % por classe) é público para quem está logado. As missões em si só aparecem para os outros nas áreas que o jogador liberar em **Perfil → Áreas visíveis no ranking** (todas começam privadas). Observações, comentários, peso, altura e IMC nunca aparecem para os outros.
- **XP:** missão concluída vale 100 XP; em andamento, até 60 XP proporcionais ao progresso. A cada 100 XP sobe um nível. Medalhas: Bronze, Prata, Ouro e Diamante ao concluir 1, 2, 3 e 5 missões. A regra fica em `app-core.mjs`, usada pelo navegador e pelo servidor.

## Rodar no computador (desenvolvimento)

Requer Node.js 22.16 ou superior. Sem dependências para instalar.

```
npm run dev        # ou INICIAR-MASTER-PRIME.bat → http://localhost:8080
npm test           # testes da API
```

O servidor de desenvolvimento (`api/dev.mjs`) serve o app, roda a API com um banco em `.dev/metas.db` e busca o catálogo LPC do site publicado (a pasta `lpc-generator/` não fica no Git).

## Estrutura

| Caminho | O que é |
|---|---|
| `index.html`, `app.js` | Telas e lógica da interface (Início, Missões, Ranking, Perfil) |
| `api-client.mjs` | Chamadas do navegador para a API |
| `app-core.mjs` | Regras do jogo compartilhadas: classes, tipos de meta, XP, nível, medalhas |
| `tokens.css` | Cores, escala tipográfica, espaços. Componentes só usam estes tamanhos |
| `styles.css`, `character.css` | Componentes, layout de PC/celular, avatar e estúdio do personagem |
| `fonts/` | Pixelify Sans (títulos) e Roboto Condensed (texto e números), licença OFL |
| `lpc-universal.js`, `avatar-renderer.js`, `lpc-asset-store.js` | Catálogo e desenho dos personagens Universal LPC |
| `api/` | API em Node.js sem dependências (`node:http`, `node:sqlite`, `node:crypto`) e testes |
| `deploy/` | nginx, cabeçalhos de segurança, scripts de atualização e backup, commit fixo do LPC |
| `Dockerfile`, `api/Dockerfile`, `docker-compose.yml` | Imagens e serviços do servidor |

Tipografia: a Pixelify Sans só é usada no peso 400 e só em palavras (títulos, marca, nomes das classes). Números (XP, nível, posição, estatísticas) usam Roboto Condensed com dígitos de largura fixa, porque na fonte pixelada 2, 5, 7 e 9 se confundem.

## Publicação

- **Produção:** servidor próprio com Docker. `docker-compose.yml` sobe `api` (Node.js + SQLite), `web` (nginx com o site, que também encaminha `/api/` para a API) e `cloudflared` (túnel da Cloudflare). Nenhuma porta fica aberta na rede; o túnel encaminha `metas.orlandotron.com.br` para `http://web:80`.
- **GitHub Actions** (`.github/workflows/testes.yml`): a cada push roda os testes da API e monta as imagens Docker.
- **Catálogo LPC:** o Dockerfile baixa o Universal LPC no commit de `deploy/lpc-ref.txt` e compila o `dist/`. Para atualizar o catálogo de personagens, troque esse SHA.

### Servidor

O projeto fica clonado em `~/metas`. O arquivo `~/metas/.env` (fora do Git, permissão 600) tem:

```
TUNNEL_TOKEN=...                 # token do túnel da Cloudflare
METAS_DADOS=/home/orlando/metas-dados
COMPOSE_PROFILES=producao
```

O banco fica em `~/metas-dados/metas.db` e os backups em `~/metas-dados/backups/` (um por dia, 14 dias). O cron do usuário:

```
*/5 * * * * $HOME/metas/deploy/atualizar.sh >> $HOME/metas/atualizar.log 2>&1
15 3 * * *  $HOME/metas/deploy/backup.sh >> $HOME/metas/backup.log 2>&1
```

`atualizar.sh` publica sozinho cada push na `main`: reconstrói as imagens e troca os containers. Se o build falhar, a versão anterior continua no ar e a próxima rodada tenta de novo.

Administração, em `~/metas` (não há e-mail; senha esquecida se resolve aqui):

```
docker compose exec api node api/admin.mjs jogadores
docker compose exec api node api/admin.mjs nova-senha "Nome"   # gera senha provisória
docker compose exec api node api/admin.mjs excluir "Nome"
docker compose ps
docker compose logs -f api
```

Para restaurar um backup: `docker compose stop api`, copiar o arquivo de `~/metas-dados/backups/` por cima de `~/metas-dados/metas.db` (apagando `metas.db-wal` e `metas.db-shm`) e `docker compose start api`.

## Segurança

- Senhas com scrypt (N=2¹⁵) e sal aleatório; o banco guarda só o hash do token de sessão.
- Limite de tentativas de login (por rede e por jogador) e de cadastros por rede; campo-isca contra robôs.
- Toda alteração exige JSON e origem igual à do site (proteção contra CSRF), além do cookie `SameSite=Lax`.
- O servidor valida cada campo; o personagem só aceita caracteres seguros, porque é desenhado na tela dos outros.
- nginx envia CSP restrita (sem scripts nem estilos embutidos), HSTS, `nosniff` e bloqueio de iframe.
- Exclusão da própria conta em **Perfil → Excluir minha conta** apaga jogador, missões e histórico.

## Tipos de metas

- **Concluir até uma data** (marco) e **missão única** (sim/não).
- **Quantidade:** livros, páginas, cursos.
- **Medida:** peso, medidas, distância; aceita reduzir até o alvo a partir de um valor inicial.
- **Ritmo/tempo:** pace de corrida, tempo de prova (menor é melhor).
- **Frequência:** vezes por semana/mês/ano. **Hábito:** dias de consistência. **Tempo acumulado:** horas, dias.
- **Dinheiro:** juntar, ganhar, quitar ou reduzir valores.

Os números aceitam vírgula (`5,5`) e milhar com ponto (`10.000`). Metas numéricas são concluídas automaticamente ao atingir o alvo.

## Estúdio de personagens

O editor usa os metadados, paletas e spritesheets do Universal LPC: mais de 600 componentes em dez categorias, com busca, miniaturas, variantes e cores. Peças bloqueadas podem ser experimentadas sem serem salvas. Cabelos liberam no nível 2, torso e pernas no 3, braços e pés no 4 e 5; acessórios, ferramentas e armas com as medalhas de Bronze, Prata e Ouro; opções corporais especiais com nível 5 ou medalha Diamante.

Peso e altura são opcionais e privados; o IMC adulto só é mostrado para quem escolhe “20 anos ou mais”, é informativo e não altera a aparência do personagem.

## Licenças e créditos

O gerador Universal LPC é GPL-3.0 e os sprites têm licenças individuais (CC0, CC-BY, CC-BY-SA, OGA-BY, GPL). Os créditos dos artistas são publicados em `/lpc-generator/CREDITS.csv`, com link no estúdio do personagem. As fontes são OFL (`fonts/`).

Projeto LPC: https://github.com/LiberatedPixelCup/Universal-LPC-Spritesheet-Character-Generator
