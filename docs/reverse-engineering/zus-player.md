# Zus Player 1.0.4 — engenharia reversa funcional

Referência para a paridade de funcionalidades do Zeus (TIA-758). Análise estática do pacote instalado em `/Applications/Zus Player.app`, sem executar a app. Descreve comportamento; nenhum código da Zus é copiado para o Zeus.

**Legenda:** [O] observado no código, [I] inferido.

## Arquitectura

- **Stack [O]:** Tauri (Rust), com frontend SvelteKit em SPA (SSR desligado) e libmpv nativo em `Contents/Frameworks/libmpv.2.dylib`.
- **Frontend [O]:** vem embebido no binário, comprimido em brotli numa tabela de ponteiros (caminho → bytes). Foram extraídos 114 ficheiros.
- **Vídeo [O]:** a superfície mpv fica por trás do webview, e o JS abre-lhe «buracos» transparentes com uma máscara SVG. No Zeus usamos `<video>` com hls.js ou mpegts.js.
- **Dados [O]:** SQLite (`zus.db`) com WAL. Tabelas:
  - `playlists`, `channels`, `vod`, `series`;
  - `epg_programs`, `epg_sources`;
  - `watch_history`, `playlist_prefs`, `settings`;
  - `sync_outbox`, `recordings`, `downloads`;
  - `meta_cache`, `meta_items`.
- **Rotas [O]:** `/`, `/live`, `/guide`, `/movies`, `/movies/[id]`, `/series`, `/series/[id]`, `/history`, `/multi`, `/recordings`, `/playlists`, `/settings`.
- **IPC [O]:** cerca de 140 comandos, agrupados por família:
  - leitor: `player_*`
  - canais: `channel(s)_*`
  - filmes: `vod_*`
  - séries: `series_*`
  - guia: `epg_*`
  - histórico: `watch_*`
  - metadados: `meta_*`
  - legendas: `opensubs_*`
  - catch-up e gravações: `catchup_*`, `recording_*`
  - downloads: `download(s)_*`
  - sincronização: `sync_*`, `sync_devices_*`
  - fontes alternativas: `backup_*`
  - conta e loja: `account_*`, `store_*`
  - preferências: `prefs_*`, `settings_*`

## Leitor (fase A — TIA-759)

### Modos e anatomia

- **Modos [O]:** um único leitor global com os modos `hidden`, `fullscreen` (dentro da janela), `inline` (pré-visualização em Live/Guia) e `mini`, a que se somam o ecrã inteiro do sistema e o PiP.
- **Barra de topo:** voltar (continua a tocar), título e subtítulo, e etiquetas de resolução (4K/1440p/1080p/720p/SD), HDR, 5.1/7.1, temporizador e fonte alternativa.
  - Episódio: o subtítulo mostra `T:E · título`.
  - Directo: o subtítulo mostra `programa · início–fim · A seguir`.
- **Barra de baixo:**
  - Seekbar com buffer, posição sob o rato, capítulos e tooltip; o seek só acontece ao largar. Em directo é substituída pela barra do programa EPG.
  - Botões: play, ±N s (canal ±1 em directo), volume 0–150, tempo (alterna para restante), capítulo, próximo episódio, episódios, gravar, canais, catch-up, fontes, legendas, áudio, definições, PiP e ecrã inteiro.
- **Menus exclusivos:**

  | Menu       | Conteúdo                                                                                                                                                                                  |
  | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Legendas   | desligadas, faixas Forced/SDH, pesquisa online, ficheiro, estilo, atraso ±0,1 s                                                                                                           |
  | Áudio      | faixas, atraso ±0,05 s, modo noite (dynaudnorm)                                                                                                                                           |
  | Definições | velocidade 0,25–2, aspecto Original/16:9/4:3/21:9/Esticar/Zoom, qualidade, desentrelaçar, temporizador 15–120 min ou «fim», captura, informação técnica (actualizada a cada 1 s), atalhos |

- **OSD:** dura 1,2 s; o pulso de play/pause, 600 ms. Os controlos escondem-se após `controlsHideSeconds` (3,5 s), e o cursor também.

### Atalhos

| Tecla              | VOD / episódio                                         | Directo                                 |
| ------------------ | ------------------------------------------------------ | --------------------------------------- |
| Espaço, K          | play/pause                                             | —                                       |
| ←/→, J/L           | ±`seekSeconds`                                         | —                                       |
| ↑/↓, PgUp/PgDn     | volume ±5                                              | canal ±1                                |
| 0–9                | —                                                      | número do canal (salta ao fim de 1,5 s) |
| Enter              | —                                                      | lista de canais                         |
| C                  | legendas on/off, repondo a última faixa                | igual                                   |
| Z / X              | atraso das legendas ±0,1 s                             | igual                                   |
| < / >              | velocidade                                             | —                                       |
| N                  | próximo episódio                                       | —                                       |
| I, B, A, M, F, +/- | info, fontes, aspecto, mudo, ecrã inteiro, volume      | igual                                   |
| Esc                | fecha o menu → sai do PiP → sai do ecrã inteiro → mini | igual                                   |

- **Rato:** um clique pausa com 220 ms de espera; o duplo clique alterna o ecrã inteiro; a roda controla o volume.
- **Media Session (macOS):** play/pause/seek; «seguinte» muda de canal ou passa ao próximo episódio.

### Robustez

- **Watchdogs:** 15 s após o load em directo, 25 s em VOD e 20 s em buffering.
- **Retries:** em directo até 5, com espera `min(1000·2^n, 10000)` ms; em VOD até 3, com `2000·2^n` ms, retomando a posição.
- **Fim do directo:** reconecta, com espera crescente até 30 s.
- **Failover:** quando o stream cai, `backup_sources` procura o mesmo conteúdo noutras listas (exacto, nome semelhante ou outra língua) e troca sozinho até 4 vezes, mostrando o toast «A tocar a partir de {lista}».

### Persistência

- **Progresso:** `watch_record` grava ao iniciar, a cada 10 s e ao pausar, parar ou terminar. Retoma-se entre 10 s e 95 %, e 95 % conta como visto.
- **Faixas:** a escolha de áudio e legendas fica guardada por conteúdo (`live:`/`movie:`/`series:`, máximo 400) e é reaplicada uma vez.
- **Estado do leitor:** volume e mudo guardados; também o canto do mini-leitor e o rectângulo do PiP.
- **Não guardados:** velocidade, aspecto, atrasos e modo noite.

### Correspondência no Zeus

- **Núcleo partilhado em `apps/web/src/shared/player/`:**

  | Ficheiro           | Papel                                                        |
  | ------------------ | ------------------------------------------------------------ |
  | `usePlayer.ts`     | controlador                                                  |
  | `useTracks.ts`     | faixas hls.js ou nativas, memória por título, atraso de cues |
  | `PlayerChrome.tsx` | UI aprovada e mini-leitor                                    |
  | `models.ts`        | regras puras, testadas em `tests/player-core.test.ts`        |
  | `recovery.ts`      | retries com orçamento                                        |

- **Diferenças em relação à Zus:**
  - **Desentrelaçar:** não existe em HTML5, por isso não está no menu.
  - **Modo noite:** usa o `DynamicsCompressor` do Web Audio, só em fontes da mesma origem.
  - **Volume:** máximo de 100 % (o `<video>` não amplifica).
  - **Mini-leitor:** existe no módulo TV, cuja navegação é interna. No Cinema, as páginas recarregam e o leitor oferece PiP.

## Navegação e conteúdo (fases B e D)

- **Shell:**
  - Sidebar com ícones: Início, Live, Filmes, Séries, Guia, Multi e Gravações, e no fundo Playlists e Definições.
  - Navegação espacial (setas por geometria, Tab entre secções, gamepad); voltar com Esc, Backspace, ⌘[ ou os botões laterais do rato.
- **Início:**
  - Hero rotativo de 9 s (pára com hover ou foco, ou com a janela escondida) e «Continuar a ver» com até 20 itens.
  - Linhas TMDB de tendências, canais recentes, canais favoritos, «Adicionados recentemente» e até 6 géneros de filmes e 6 de séries.
  - Cada linha liga e desliga em `homeRows`.
  - Pesquisa global: mínimo de 2 caracteres, espera de 180 ms, 8 resultados por tipo.
- **Live:**
  - 3 colunas redimensionáveis: categorias, lista virtual de 56 px em páginas de 300, e painel com pré-visualização e EPG de −2 h a +24 h (−12 h com catch-up).
  - O 1.º clique pré-visualiza e o 2.º abre o ecrã inteiro.
  - Ordenações: padrão, nome, número, vistos recentemente, mais vistos.
  - A tecla `f` marca favorito; há botão para esconder o canal.
- **Guia:**
  - Blocos de 30 min; a janela mostra 2 a 8 h, conforme a largura.
  - 10 dias (−3…+6); a roda move ±30 min e PgUp/PgDn a janela inteira.
  - Buracos mostram «Sem informação»; há linha do agora.
  - 1.º clique selecciona; o 2.º toca, ou faz catch-up num programa passado.
  - Gravar com margem de −60 s/+120 s.
- **Filmes e Séries:**
  - Coluna de géneros (com Favoritos e Histórico) e grelha virtual de 160×295.
  - Ordenações: nome, adicionados, rating, ano (só filmes), vistos.
- **Detalhe:**
  - Backdrop, ratings TMDB e IMDb, certificação e codecs, trailer, download e favorito.
  - «N versões»: o mesmo título em várias línguas, identificado pela etiqueta `[PT]`; a língua escolhida passa para o topo.
  - Elenco, relacionados e match TMDB manual.
  - Séries: chips por temporada, progresso por episódio e próximo episódio (o último visto, ou o seguinte se já passou dos 95 %).
- **Histórico:** até 200 entradas, com «remover» e «limpar tudo» (com confirmação).
- **Preferências por lista:**
  - Categorias escondidas e ordem por secção.
  - Canais escondidos, identificados pelo URL.
  - Filtro de adultos por regex, com opção.
  - O PIN protege só a edição da lista.

## Catch-up, gravações, multi-ecrã, legendas e downloads (fases C, E, F)

- **Catch-up:**
  - O canal indica `catchup` (default, append, flussonic, xc ou shift) e `catchup_days`; no Xtream usa `/timeshift/`.
  - No leitor é um timeshift: dentro do buffer o seek é nativo; fora dele pede um link novo, com espera de 250 ms e limite em `[início, min(fim, agora) − 60 s]`.
- **Gravações:**
  - Imediata a partir do leitor, ou agendada a partir do guia.
  - Estados: Agendada, A gravar, Concluída, Parada, Falhada; um scheduler no backend inicia e pára.
- **Multi-ecrã:**
  - Layouts 2, 1+2, 2×2, 1+3, 3×2 e 1+5.
  - O som sai só do ecrã focado (escolhe-se com 1–6 ou clique); há «Tornar principal», trocar e fechar.
  - Cada célula tem o seu watchdog e os seus retries, e guarda-se a última sessão para restaurar.
- **OpenSubtitles:**
  - Pesquisa por título, temporada, episódio, língua, fps e altura.
  - Os resultados marcam «melhor correspondência» e «ajusta a este vídeo» (fps a ±0,15).
  - A legenda e o atraso ficam guardados por título; o convidado tem 5 downloads por dia.
- **Estilo de legendas:**
  - Fonte, tamanho, negrito/itálico, cor, contorno, sombra, caixa de fundo, elevação e substituir estilos ASS.
  - 5 predefinições.
- **Downloads:**
  - Filme, episódio, temporada ou série inteira, numa fila sequencial com pausa e retoma.
  - Ao lado de cada ficheiro guarda `.json`, poster e miniatura; a reprodução local tem prioridade.

## Definições (fase G)

- **15 secções em 4 grupos:**
  - Geral: aparência, região, arranque, Início.
  - Ver: leitor, legendas, streaming, fontes alternativas.
  - TV e guia: live, guia.
  - Listas e conta: listas, metadados, conta, sincronização, dados, sobre.
- **Pesquisa:** insensível a acentos.
- **Valores por omissão:** os do leitor estão na tabela de `DEFAULT_SETTINGS` (`shared/player/models.ts`). Os restantes:

  | Definição       | Valor por omissão |
  | --------------- | ----------------- |
  | `bufferSeconds` | 30                |
  | `streamFormat`  | ts                |
  | `autoSyncHours` | 24                |
  | `epgSyncHours`  | 12                |
  | `showAdult`     | false             |
  | `metaSource`    | off/tmdb/cinemeta |
  | `uiScale`       | 0,85–1,3          |
  | `timeFormat`    | 24h               |
  | `startupPage`   | home              |

## Fora de âmbito no Zeus

- Loja e pagamento.
- Conta presa ao hardware (MAC, `IOPlatformUUID`).
- Painel `zusplayer.com`.
- Modo demo.
- Emparelhamento de dispositivos: o Zeus já sincroniza por Membro no servidor.
