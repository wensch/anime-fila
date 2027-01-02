# CrunchySync

App Android (APK) para gerenciar o histórico da Crunchyroll pelo celular, sem computador:

- **Séries:** histórico agrupado por série (como no iOS), com remoção da série inteira num toque.
- **Remoção em massa:** marque várias séries e remova de uma vez. Como a API do histórico só entrega os episódios mais recentes, o app também pega os IDs de todos os episódios da série no catálogo (temporadas, episódios e versões dubladas) e apaga os mais antigos que o histórico não lista; depois **confere de novo** o histórico e avisa se algo ainda aparece. Mostra o progresso e permite cancelar.
- **Filtros:** texto, datas (da última vez assistida, nas séries), ordenação e "sem assistir há mais de N meses". O painel mostra desde quando o app enxerga o histórico e avisa quando o filtro pede algo mais antigo que isso.
- **Alcance do histórico:** "Carregar até" vai de 100 a 5000. O app tenta páginas grandes e, se a API recusar, volta às de 100; o que sai da janela da Crunchyroll continua guardado no aparelho (histórico acumulado), então o alcance cresce com o uso.
- **Diagnóstico → Investigar a API:** sonda só de leitura que registra a *forma* (campos e tipos, nunca valores) das respostas de endpoints candidatos (Fila/watchlist, progresso, metadados e catálogo); serve para evoluir o app.
- **Navegação (3 telas):** **Agora** (Continuar assistindo, a mesma lista dos widgets), **Temporada** (os animes que você acompanha por temporada ou mês, com PDF) e **Histórico** (Séries e Episódios, busca, filtros, seleção e remoção em massa). O menu ⋮ tem Diagnóstico e Sair. O botão Voltar do Android fecha painéis e menus, sai da seleção, volta da série aberta para a tela de onde veio (Agora, Temporada ou Séries) e leva as outras telas para Agora antes de sair do app; Séries e Episódios guardam filtros separados; as abas e a busca ficam fixas ao rolar; alvos de toque de 48 px.
- **Capas no aparelho:** as capas das séries são salvas no armazenamento do celular e abrem na hora, sem baixar de novo; as abas ficam montadas, então trocar de aba não recarrega nada.
- **Assistindo agora:** na tela Agora, abaixo da fila, a lista dos animes com episódio visto nos últimos 30 dias (foto, nome, último episódio e há quanto tempo). Se já saiu o próximo episódio, o card mostra "▶ Ep. N disponível" e abre direto na Crunchyroll; tocar no card abre os episódios da série. Botões **Copiar** (a lista em Markdown, para colar num .md, .txt, nota ou conversa) e **PDF**.
- **Isekanto, automático:** na tela Agora, "Conectar ao Isekanto" abre <https://isekanto.mawen.app> para você autorizar. Depois disso, o que você termina na Crunchyroll (série, temporada, maior episódio e data) vai para a sua lista sozinho: ao abrir o app e na atualização em segundo plano (~30 min). O progresso só avança, e o Isekanto repassa ao MyAnimeList se estiver ligado. O código do aparelho só serve para esse envio; nada da sua conta da Crunchyroll sai do celular. Sair da conta ou tocar em Desconectar encerra. O botão "Buscar da Crunchyroll" do Isekanto abre o app por `crunchysync://sync?n=<hora>`, que busca, envia e volta para o navegador. Com a economia de bateria do celular ligada, o Android corta a internet do app fechado: a busca do widget roda como trabalho expresso, e a tela Agora oferece liberar o app (**Liberar**). Código em `radar.ts`, `state/radar.state.ts`, `RadarClient.java`.
- **Continuar assistindo:** tela **Agora**, como a fila da Crunchyroll: um cartão por série, ordenado pelo **lançamento do episódio** (o mais novo primeiro). Se o último episódio que você viu já terminou, o cartão mostra o **próximo episódio já lançado** (buscado no catálogo da série, com temporadas e dublagens) e a data em que ele saiu; se você parou no meio, continua o mesmo episódio com a barra de progresso; **séries terminadas, ou em dia com os lançamentos, saem da fila** e voltam quando sair episódio novo. O resultado de cada série fica guardado no aparelho (6 h sem próximo, 24 h com próximo), então a abertura não refaz as consultas. Se o catálogo falhar ou faltar dado, a série continua na fila (nunca some por engano). Tocar num cartão **abre o episódio no aplicativo da Crunchyroll** (pelo link `https://www.crunchyroll.com/watch/<id>`, com o pacote `com.crunchyroll.crunchyroid`; sem o app instalado, abre no navegador). Em Histórico > Episódios cada linha tem um botão de play que faz o mesmo, sem marcar a caixinha de seleção; para ver os episódios de uma série toque no card dela (Histórico > Séries, ou Temporada). O botão de ajustes no título troca o **estilo** (Carrossel, Lista ou Destaque, com o primeiro item grande) e o **tamanho** (Pequeno, Médio, Grande); a escolha fica salva no aparelho.
- **Widgets na tela inicial (Android/Samsung):** três widgets em *Widgets → CrunchySync*: **Destaque** (o lançamento mais novo, grande; 2×2), **Carrossel** (até 6 cartões lado a lado, conforme a largura; 4×2) e **Lista** (até 10 linhas, conforme a altura; 4×3). São redimensionáveis: esticar o widget mostra mais itens. Mostram a mesma fila "Continuar assistindo" (lançamentos mais novos primeiro), com miniatura, progresso e "Lançado há…"; tocar num item abre o episódio no aplicativo da Crunchyroll (tocar no título abre o CrunchySync). Os widgets só leem a última lista que o app guardou (nunca falam com a Crunchyroll), então se atualizam quando o app atualiza o histórico, e o "há N dias" é redesenhado a cada 30 min. Plugin `HomeWidget` em `app/android/.../HomeWidgetPlugin.java`.
- **Tela Temporada:** os animes que você assiste, só com a foto e o nome, vistos de um de dois jeitos (você escolhe): **Por temporada** (padrão: escolha Outono 2026 e veja todos os animes dessa temporada que você acompanha, qualquer que seja o mês em que assistiu) ou **Por mês** (o que você assistiu em cada mês, ou "Tudo"). Temporada de anime: Inverno jan–mar, Primavera abr–jun, Verão jul–set, Outono out–dez. A temporada vem do catálogo da Crunchyroll (`season_tags`); quando o catálogo não informa, é deduzida pela data de lançamento do episódio mais antigo que você viu da série. Tocar numa série abre os episódios dela e o Voltar traz de volta para Temporada. Um anime que estreou numa temporada e continua na seguinte aparece nas duas (conta a temporada de lançamento dos episódios que você viu). Períodos anteriores ao que o app enxerga do histórico avisam que podem estar incompletos. Os botões **Copiar** (texto em Markdown) e **PDF** exportam a lista que está na tela com foto e nome, 3 por linha: abre a impressão do Android, onde você escolhe "Salvar como PDF" (plugin `PdfPrint`).
- **Recap do ano:** em dezembro e janeiro aparece um cartão na tela **Agora**; no resto do ano, está no menu ⋮. Monta até 9 imagens 9:16 (animes, episódios e horas, o mais visto, gêneros, meses, horário, maratona e resumo) com o histórico da própria pessoa, e o botão **Enviar** abre o compartilhar do Android. **Fazer vídeo** filma as mesmas telas num MP4 vertical de cerca de 30 s, sem som, no próprio aparelho (`recap-video.ts`, WebCodecs com `mediabunny`). Tudo acontece no aparelho: não precisa de conta no Isekanto. Só conta episódio terminado; se a Crunchyroll não entregar o ano inteiro, as imagens dizem a partir de que dia contam. Filmes ficam de fora. Código em `recap.ts` (números), `recap-slides.ts` (desenho), `state/recap.state.ts` e `ShareImagesPlugin.java`.
- **Copiar o ano:** em Temporada > Por mês, copia tudo que você viu no ano (cada episódio, com dia, hora e a porcentagem do que ficou pela metade). Há um botão para o ano da retrospectiva (em janeiro, o que acabou) e outro para o ano antes dele, para comparar. Código em `year-text.ts`.
- **Fonte da fila:** a lista "Continuar assistindo" da própria Crunchyroll (`/content/v2/discover/{conta}/watchlist`: o próximo episódio de cada série que você está vendo; séries terminadas ou em dia, filmes e séries nunca começadas ficam de fora), ordenada pelo lançamento do episódio. Se essa lista não responder no formato esperado, o app monta a fila a partir do histórico (plano B). O Diagnóstico mostra qual fonte está valendo e o botão **Atualizar os widgets agora** roda a busca em segundo plano e registra o resultado (fonte, última atualização, erro).
- **Atualização sozinha (sem abrir o app):** o Android atualiza os widgets em segundo plano a cada ~30 min (`RefreshJobService`) e também quando redesenha os widgets; cada widget tem um botão ⟳ para atualizar na hora e mostra "Atualizado há…" (ou "Entre de novo no app" se a sessão da Crunchyroll caiu). A busca roda num WebView escondido (a mesma sessão e o mesmo cookie do Cloudflare do app) que executa `bg-sync.js`, gerado por `npm run build:bg` a partir do mesmo TypeScript do app (`src/app/bg-sync.ts`: histórico, próximo episódio, fila), então a lógica é única e testada. O Android pode espaçar esses trabalhos em apps pouco usados; o botão ⟳ garante a atualização manual. Dentro do app, voltar do segundo plano atualiza sozinho se a lista tem mais de 3 min.
- **Seleção rápida:** segure a capa de uma série para começar a selecionar (já marcando aquela); as datas dos cards são relativas ("há 2 dias", o dia exato fica no toque longo do texto no navegador).
- **Listas longas:** botão "voltar ao topo" e a rolagem de cada tela é lembrada ao ir e voltar de uma série aberta.
- **Abertura rápida:** mostra a última lista guardada na hora e atualiza por trás.
- **Histórico > Episódios:** lista completa, filtro por texto, intervalo de datas e número do episódio; seleção múltipla para remover episódios avulsos.
- **Login na página oficial:** o app abre o site da Crunchyroll num WebView; você digita e-mail e senha lá (o app nunca os vê) e a sessão é renovada pelo cookie do site.
- **Sem servidor:** todas as chamadas saem de dentro desse WebView (plugin Android `PageFetch`, em `app/android/.../PageFetchPlugin.java`), com o IP do seu celular. Isso é necessário porque o Cloudflare da Crunchyroll barra clientes HTTP comuns (erro 403 "Just a moment...").

## Dois nomes de app

O Google só registra, na conta gratuita de distribuição limitada, um nome de pacote que nunca foi visto no Android. Por isso o app passa de `dev.crunchysync.app` para `app.mawen.crunchysync`, com a mesma chave. Para o Android são dois apps. O workflow compila e publica os dois: o novo na release `crunchysync` (o link dos amigos, só para celulares autorizados no Android Developer Console) e o antigo na `apk-latest`, por onde ele se atualiza. O app antigo deixa uma cópia do histórico que só um app com a mesma assinatura lê; o novo a importa e oferece desinstalar o antigo (`MovePlugin.java`, `MoveProvider.java`, `move.state.ts`). Login, widgets e Isekanto precisam ser refeitos no novo.

## Instalar o APK (pelo celular)

1. Abra a aba **Releases** do repositório no GitHub e entre em **CrunchySync** (o celular precisa ter sido autorizado).
2. Baixe `CrunchySync.apk` e abra o arquivo (o Android pedirá para permitir instalar de fontes desconhecidas).
3. Abra o app, toque em **Entrar** e faça login na página da Crunchyroll (conclua a verificação, se aparecer).

O APK é gerado pelo workflow `.github/workflows/apk.yml` a cada push em `main` ou `claude/**` (também dá para rodar manualmente em Actions > Build APK).

### Atualizações

O app avisa quando há build novo na release e atualiza por dentro (baixa o APK, mostra o progresso e abre a confirmação do Android; na primeira vez o Android pede para permitir instalar apps desta fonte). Precisa da assinatura fixa abaixo.

### Assinatura fixa (obrigatória para atualizar por cima)

Sem configuração, o APK é assinado com uma chave de debug que muda a cada build; para atualizar, desinstale a versão anterior antes (você só precisa entrar de novo). Para assinar sempre com a mesma chave, crie um keystore e adicione estes *secrets* no repositório: `ANDROID_KEYSTORE_BASE64` (o arquivo em base64), `ANDROID_KEYSTORE_PASSWORD` e `ANDROID_KEY_ALIAS`.

## ⚠️ API não oficial e não verificada

A Crunchyroll não tem API pública. O token (`/auth/v1/token` com `grant_type=etp_rt_cookie`, cliente OAuth do site), a listagem (`/content/v2/{account}/watch-history`) e a exclusão (`DELETE .../watch-history/{id}`) foram escritos de memória e **nunca foram testados contra o serviço real** (os testes usam uma Crunchyroll simulada). Podem falhar no primeiro uso.

Se falhar: toque em **Diagnóstico** no app. Ele lista cada chamada (método, caminho, status e erro; nunca senha ou token). Tire um print e use-o para corrigir. Os caminhos e o cliente OAuth também podem ser editados ali em *Configurações avançadas da API*, sem gerar novo APK. Todos os detalhes da API estão em `app/src/app/endpoints.ts`.

## Desenvolvimento

```bash
cd app
npm ci --legacy-peer-deps
npm test                 # agrupamento, filtros, datas, fila, meses/temporadas, segundo plano e cliente da API (vitest)
npm run format:check     # Prettier (também roda no CI)
npx ng build && npx cap sync android
npm run build:bg         # empacota src/app/bg-sync.ts em android/.../assets/bg-sync.js (atualização dos widgets em segundo plano; o CI também roda)
```

No navegador (`npm start`) o login não funciona (só existe no APK); a lógica de listas e filtros é coberta por `npm test`. Angular 21 (o 22 exige Node ≥ 22.22.3), Tailwind 4, Capacitor 8.

## Organização do código (`app/src/app/`)

- `state/` — o estado do app, em serviços de signals: `DataStore` (histórico, capas, temporadas, fila, sessão e busca), `HistoryState` (filtros e seleção do Histórico), `AnimesState` (Temporada e PDF), `RemovalService` (remover séries e episódios), `WidgetSync` (widgets), `NavService` (telas, série aberta e botão Voltar) e `NoticeService` (avisos).
- `ui/` — uma pasta de componentes, um por parte da tela: `now-view`, `season-view`, `history-toolbar`, `history-view` (+ `series-grid`, `episode-list`), `remove-dialog`, `update-dialog`, `diagnostics-panel`.
- `app.ts` — só a casca (cabeçalho, menu, login, as três telas).
- Na raiz de `src/app/`: a lógica pura e testada (`history`, `months`, `queue`, `watchlist`, `bg-sync`, `navigation`...) e os serviços de rede/armazenamento.
