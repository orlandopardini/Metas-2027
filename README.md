# Master-Prime 2027 — protótipo web

## Como executar
1. Extraia o projeto completo e instale Python 3.
2. Execute `INICIAR-MASTER-PRIME.bat` e acesse `http://localhost:8000`.
3. Na tela **CRIAR CONTA**, cadastre um usuário local; os dados ficam neste navegador.

Os dados locais são separados por endereço. Se você já tinha uma conta usando `file://`, ela não será exibida automaticamente em `http://localhost:8000`; nesse endereço, cadastre uma nova conta.

O cadastro, as metas e o editor LPC já compilado funcionam sem Node.js. Para recompilar o editor, instale uma versão do Node suportada pelo upstream e execute `PREPARAR-EDITOR-LPC.bat`. Se `lpc-generator/` não veio no ZIP, restaure essa pasta antes de preparar o editor.

O editor LPC usa os arquivos compilados em `lpc-generator/dist/` e deve ser aberto por HTTP (`http://localhost:8000`), não diretamente por `file://`. A pasta `assets/characters/` e os arquivos em `src/` são recursos legados opcionais, não necessários para carregar os componentes LPC. Versões do Node suportadas pelo upstream: 22.19+, 24.x ou 26+.

## Publicação online
O `lpc-generator/` não fica no Git. Os dois destinos abaixo baixam o Universal LPC no commit fixado em `deploy/lpc-ref.txt`, compilam o `dist/` e publicam junto com o app, além de `CREDITS.csv` e `LICENSE`. Para atualizar o catálogo de personagens, troque o SHA nesse arquivo.

- **Produção — https://metas.orlandotron.com.br:** servidor próprio com Docker (`docker-compose.yml`): um container `nginx` com o site e um `cloudflared` com o túnel da Cloudflare. Nenhuma porta fica aberta na rede; o túnel encaminha `metas.orlandotron.com.br` para `http://web:80`.
- **Prévia — https://orlandopardini.github.io/Metas-2027/:** GitHub Pages, publicado a cada push na `main` (`.github/workflows/pages.yml`).

### Servidor
O projeto fica clonado em `~/metas`. O token do túnel fica em `~/metas/.env` (`TUNNEL_TOKEN=...`, permissão 600, fora do Git). O cron do usuário roda `deploy/atualizar.sh` a cada 5 minutos: quando a `main` muda, ele reconstrói a imagem e troca o container; se o build falhar, o site anterior continua no ar e o log fica em `~/metas/atualizar.log`.

```
*/5 * * * * /home/orlando/metas/deploy/atualizar.sh >> /home/orlando/metas/atualizar.log 2>&1
```

Comandos úteis em `~/metas`: `docker compose ps`, `docker compose logs -f cloudflared`, `curl -I http://127.0.0.1:8088/`.

Mesmo online, cada pessoa tem os próprios dados no navegador que usa: não há backend, sincronização nem ranking entre aparelhos.

## Arquivos
- `index.html`: estrutura das telas e janelas modais.
- `styles.css`: identidade visual pixel-art responsiva.
- `character.css`: estilos da personalização e evolução visual do personagem.
- `app.js`: navegação, cadastro/login local, metas, progresso, XP e persistência.
- `avatar-renderer.js`: renderiza os personagens LPC nas prévias do editor e do dashboard.
- `lpc-universal.js`: carrega o catálogo local, mostra miniaturas e compõe camadas LPC no canvas.
- `lpc-generator/`: fonte Universal LPC, spritesheets, créditos e módulos compilados usados pelo editor.
- `lpc-generator/CREDITS.csv` e `lpc-generator/LICENSE`: créditos e licença preservados do projeto upstream.

## Tipos de metas contemplados
- **Concluir até uma data:** projeto, curso, certificação, entrega ou marco.
- **Quantidade:** livros, páginas, cursos, quilômetros, peças etc.
- **Medida numérica:** peso, medidas corporais, distância, horas ou qualquer unidade.
- **Ritmo/tempo:** pace de corrida, tempo de prova ou desempenho em que menor pode ser melhor.
- **Frequência:** vezes por semana/mês/ano.
- **Hábito:** dias de consistência.
- **Duração acumulada:** horas, minutos ou dias.
- **Financeiro:** juntar, ganhar, quitar ou reduzir valores.
- **Binária:** missão única concluída/não concluída.

Cada meta aceita classe, descrição, valor-alvo, valor atual, unidade, direção de melhoria, prazo, prioridade e observações. O progresso é atualizado manualmente pela janela de atualização.

## Importante: limites desta versão
Este é um **protótipo front-end**. Cadastro, senha e metas ficam no `localStorage` do navegador e não são enviados para servidor. A senha não tem proteção adequada para produção; não use credenciais reais. O painel de grupo só lista usuários criados no mesmo navegador/dispositivo. Para publicar para seus amigos, permitir login em vários celulares, sincronização, recuperação de senha, ranking global e segurança real, conecte um backend (por exemplo Supabase ou Firebase), implemente autenticação segura e regras de acesso.

A regra de XP nesta demonstração é simples: metas concluídas valem 100 XP; metas em andamento acumulam XP proporcional ao progresso. É possível ajustar essa regra no `app.js`.

## Estúdio de personagens
O editor usa diretamente os metadados, paletas e spritesheets do Universal LPC em `lpc-generator/dist`. Os 657 componentes são organizados em dez categorias, com busca, miniaturas PNG, variantes e cores; as roupas bloqueadas podem ser experimentadas temporariamente no personagem sem serem salvas ou desbloqueadas. O botão **PERSONAGEM PADRÃO · SEM ROUPAS** restaura corpo e rosto sem vestimentas. Cabelos são liberados no nível 2, torso e pernas no nível 3, e braços e pés nos níveis 4 e 5. Acessórios, ferramentas e armas são liberados por medalhas de Bronze, Prata e Ouro, recebidas ao concluir 1, 2 e 3 missões; as opções corporais especiais exigem nível 5 ou medalha Diamante (5 missões). Os marcos conquistados ficam registrados no perfil. O avatar salvo usa essas mesmas camadas LPC no dashboard. O catálogo e os PNGs são carregados localmente, sem chamadas ao GitHub durante o uso. Créditos e licenças individuais estão em `lpc-generator/CREDITS.csv`.

## Fase 1 — personagens
Cada perfil local pode escolher entre seis tipos corporais LPC: masculino, feminino, adolescente, criança, musculoso e grávida. A prévia e o avatar do dashboard são compostos com os PNGs originais do catálogo. O personagem do dashboard tem um movimento idle suave, desativado quando o sistema operacional solicita movimento reduzido.

A arte fornecida não tem camadas próprias de nariz nem tons de pele alternativos; esses controles não são simulados. A aparência corporal também não é alterada por indicadores de saúde.

O editor também permite informar peso e altura voluntariamente e mostra o IMC adulto em tempo real somente quando a pessoa seleciona “20 anos ou mais”. Para menores de 20 anos o cálculo adulto não é exibido. O IMC é informativo, não diagnóstico, e não determina o tipo corporal LPC escolhido pelo usuário. Esses dados ficam no `localStorage` deste navegador.


## Integração local com Universal LPC

O repositório do Universal LPC está incluído em `lpc-generator/` (código-fonte, definições de camadas, paletas, spritesheets e créditos). O Master-Prime lê os metadados e PNGs já compilados dessa cópia local e integra o editor na tela de personalização, sem iframe, nova aba ou acesso ao GitHub durante o uso.

### Preparar pela primeira vez (Windows)

1. Instale Node.js 22.19 ou superior.
2. Execute `PREPARAR-EDITOR-LPC.bat` e aguarde a instalação das dependências e a compilação.
3. Execute `INICIAR-MASTER-PRIME.bat`.
4. Abra `http://localhost:8000` e entre no jogo.
5. No Estúdio do Aventureiro, escolha o tipo corporal e selecione os componentes LPC diretamente pelas categorias e miniaturas PNG.
6. Confira a prévia composta e salve o personagem.

As escolhas de componentes e variantes são salvas no perfil local. O renderizador combina os quadros frontais das camadas LPC usando a ordem Z definida pelo catálogo; os arquivos PNG permanecem no projeto.

### Execução local

O catálogo usa módulos ES e precisa ser servido por HTTP local (por exemplo `http://localhost:8000`), não diretamente por `file://`. O script `INICIAR-MASTER-PRIME.bat` inicia um servidor Python na pasta do projeto.

### Licenças e créditos

O software do gerador é GPL-3.0. Os sprites são colaborativos e podem ter licenças individuais diferentes. O arquivo `lpc-generator/CREDITS.csv` foi preservado. Uso pessoal não elimina automaticamente as obrigações de atribuição ou licença. Se redistribuir uma cópia modificada do gerador, cumpra a GPL-3.0 e inclua os avisos e fontes correspondentes.

Projeto: https://github.com/LiberatedPixelCup/Universal-LPC-Spritesheet-Character-Generator
