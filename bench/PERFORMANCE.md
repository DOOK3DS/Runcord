# Runcord — Fase 1 de Otimização de Desempenho

Relatório de baseline, profiling, otimizações e decisão sobre Rust.

- Data: 2026-12-09
- Ambiente: Windows, Node 26.14.0, Chromium do Discord 1.0.9271 (Electron), Rust 1.100.1
- Ferramentas: [`fast-anything` 1.7.0](https://github.com/EL4CTEO/fast-anything), Chrome DevTools Protocol (profiler real do renderer), esbuild
- Regra seguida: nenhuma otimização sem medição; nenhuma migração para Rust sem ganho comprovado.

---

## Fase 1 — Baseline

### Microbenchmark (harness com o código real, sem cópias)

`bench/util-bench.ts` importa os módulos reais e mede lotes de 1000 chamadas.
Valores = lotes/segundo (quanto maior, melhor).

| Workload | Antes |
|---|---:|
| classNameFactory | 992 |
| classNameToSelector | 4.416 |
| wordsFromCamel | 3.149 |
| wordsFromPascal | 5.310 |
| wordsToCamel | 3.032 |
| wordsToKebab | 6.111 |
| wordsToSnake | 5.143 |
| wordsToPascal | 2.654 |
| wordsToTitle | 2.560 |
| humanFriendlyJoin | 8.080 |
| formatDuration | 4.618 |
| makeCodeblock | 19.294 |
| toInlineCode | 5.205 |
| escapeRegExp | 4.011 |
| ChangeList | 12.824 |
| makeLazy | 38.680 |
| proxyLazy | 67 |

### Renderer real do Discord (via CDP, Runcord carregado)

Com a configuração padrão (8 plugins de API):

- CPU ocioso: **~0,1%**; nenhuma função do Runcord passou de **0,02%** do tempo amostrado.
- `DOMContentLoaded`: **~980 ms**.
- Heap JS: **142 MB** (6 plugins) / **191 MB** (8 plugins) — o heap varia com caches do Discord e da sessão, então é uma referência, não um valor fixo.
- Rolagem de mensagens: nenhuma função do Runcord apareceu no top 35.

Com **todos os 175 plugins habilitados** (mesma sessão, sem reiniciar o Discord):

- Heap JS: **228 MB** nessa medição. Esse número é **acúmulo de runtime da sessão** (mensagens, caches,
  imagens já decodificadas), não custo dos plugins: ao medir com **processo novo**, o valor cai para
  **131 MB** (ver Fase 2). Ou seja, a medição sem restart superestimava o custo em ~3×.
- CPU ocioso: ainda ~0,1%; GC subiu para ~2,1% do tempo (mais alocação).

**Conclusão do baseline:** o núcleo do Runcord não é gargalo de CPU no uso normal. Os alvos reais são
alocações em helpers chamados em todo render e o estado/caches dos plugins.

---

## Fase 2 — Profiling com fast-anything

O scan foi executado sobre os módulos reais compilados (`bench/out/*.cjs`), não sobre cópias:

```
#  function                        total     self    verdict
1  text.wordsFromCamel            11.3%    10.6%    ✓ port it
2  text.wordsFromPascal            7.3%     7.3%    ✓ port it
3  text.formatDuration             4.6%     4.6%    ✓ port it
```

O perfil do renderer ao vivo mostrou o mesmo padrão: funções do Runcord abaixo de 0,02% do tempo.
Ou seja, os candidatos portáveis são helpers puros de alta frequência, mas de custo absoluto baixo.

---

## Fase 3 — Seleção de candidatos

Critérios: alto impacto, baixo risco, ganho mensurável, assinatura preservada.

| Função | Onde é usada | Frequência | Risco | Decisão |
|---|---|---|---|---|
| `classNameFactory` | componentes base (Card, Button, Text, Switch, margens) e dezenas de plugins | a cada render | baixo | otimizar em JS |
| `classNameToSelector` | injeção de CSS dos plugins | no carregamento | baixo | otimizar em JS |
| `wordsFromCamel` / `wordsFromPascal` | títulos de cards de plugins/telas de config | por card, a cada busca/render | baixo | otimizar em JS |
| `formatDuration` | timestamps e configurações | moderada | baixo | otimizar em JS |
| `classes` | usado em todo o projeto | alta | baixo | otimizar em JS |
| `proxyLazy`, `makeLazy`, `ChangeList` | lookups e APIs de plugin | alta | baixo | não mexer (já ótimos) |

---

## Fase 4 — Otimizações aplicadas (JS)

### 1. `classNameFactory` — `src/utils/css.ts`

- **Problema:** criava `Set`, `Array.from(map)` e `join` a cada chamada (3 alocações por render).
- **Solução:** array pequeno com deduplicação por `includes` e montagem direta da string.
- **Ganho:** 992 → 6.100 lotes/s (**~6,1×**); ~1,01 µs → ~0,16 µs por chamada.
- **Memória:** elimina 2 alocações por chamada (menos pressão no GC).
- **Risco:** baixo — semântica de deduplicação/ordem preservada, inclusive arrays esparsos.

### 2. `classNameToSelector` — `src/utils/css.ts`

- **Problema:** `split` + `map` + `join` (3 arrays por chamada).
- **Solução:** um `split` + concatenação em laço.
- **Ganho:** 4.416 → 17.286 lotes/s (**~3,9×**).

### 3. `wordsFromCamel` e `wordsFromPascal` — `src/utils/text.ts`

- **Problema:** regex com lookbehind/lookahead + `.map()` + teste de regex por palavra.
- **Solução:** varredura manual por code units ASCII, sem regex e sem arrays intermediários.
- **Ganho:** `wordsFromCamel` 3.149 → 8.221 (**~2,6×**); `wordsFromPascal` 5.310 → 11.208 (**~2,1×**).
- **Risco:** baixo — 50.372 comparações contra a implementação antiga, 0 divergências (inclui UTF-16, acentos, emojis e surrogates).

### 4. `formatDuration` — `src/utils/text.ts`

- **Problema:** montava um array com valores `false`, `filter` e `join` a cada chamada.
- **Solução:** concatenação direta, mantendo exatamente o mesmo formato.
- **Ganho:** 4.618 → 16.965 lotes/s (**~3,7×**).

### 5. `classes` — `src/utils/misc.ts`

- **Problema:** `filter(Boolean).join(" ")` alocava um array intermediário.
- **Solução:** concatenação em laço.

---

## Fase 4b — Avaliação de Rust (com evidência)

O `fast-anything` gerou o crate napi-rs e gravou **500 chamadas reais** de `wordsFromCamel`.
O port em Rust foi escrito à mão respeitando UTF-16 e verificado pela ferramenta:

```
✓ 745/745 calls give the same result (400 recorded + 100 held out + 45 edge cases + 200 derived)
✓ wordsFromCamel per call: 100ns in JavaScript, 592ns in Rust: 5.9× slower
! calling into Rust costs more than this function's work, so it won't be switched on.
```

**Decisão: nenhum port Rust foi habilitado.**

Motivos objetivos:

1. O custo de cruzar a fronteira JS↔Rust (~500 ns) é **5× maior** que o trabalho da função (~100 ns).
2. O código quente do Runcord roda no **renderer** (sandbox do Chromium), que **não carrega módulos `.node` (N-API)**. Um addon nativo exigiria IPC para o processo principal, adicionando ainda mais latência.
3. O caminho correto para Rust no renderer é **WebAssembly** (Rust → wasm32), e só faz sentido para operações **em lote** com buffers grandes — por exemplo, parsing de APNG e o pipeline de quantização de pixels do `fakeNitro`/`petpet`.

Isso segue exatamente a regra do projeto: *"Não reescrever tudo em Rust. Reescrever apenas os gargalos reais."*

---

## Fase 5 — Verificação

| Verificação | Resultado |
|---|---|
| Teste diferencial dos helpers (fuzz + casos de borda) | **50.372 comparações, 0 divergências** |
| `pnpm build --dev` | OK |
| `pnpm buildWebStandalone --dev` | OK (corrigido `Vencord.user.css` → `Runcord.user.css`) |
| `pnpm test:ts` | OK |
| `pnpm lint` | OK |
| `pnpm fmt:check` | OK |
| Instalação no Discord | OK (hash do `dist` = hash instalado; Runcord carregou) |

---

## Fase 6 — Antes vs Depois

| Função | Antes (lotes/s) | Depois (lotes/s) | Ganho | Por chamada |
|---|---:|---:|---:|---:|
| classNameFactory | 992 | 6.100 | **6,1×** | 1.008 ns → 164 ns |
| classNameToSelector | 4.416 | 17.286 | **3,9×** | 226 ns → 58 ns |
| wordsFromCamel | 3.149 | 8.221 | **2,6×** | 318 ns → 122 ns |
| wordsFromPascal | 5.310 | 11.208 | **2,1×** | 188 ns → 89 ns |
| formatDuration | 4.618 | 16.965 | **3,7×** | 217 ns → 59 ns |
| Demais workloads | — | — | estável (±10%) | — |

Impacto no app: como essas funções somadas representam frações de 1% do CPU do renderer, o ganho
percebido é pequeno hoje — mas é ganho **comprovado, sem regressão e sem mudança de comportamento**,
e remove alocações do caminho de render (menos GC).

---

## Fase 2 — Memória real dos plugins (cold start)

Método: `bench/measure-plugin-heap.mjs` reinicia o Discord para cada conjunto, espera 20 s de carga,
força GC duas vezes via CDP e lê `JSHeapUsedSize`. Ou seja, mede memória **retida**, não lixo acumulado.

| Configuração | Heap | Nós no DOM |
|---|---:|---:|
| Baseline (8 plugins de API) | 112,9 MB | 3.331 |
| 29 primeiros plugins (A–C) | 124,1 MB | 3.814 |
| 15 primeiros | 123,4 MB | 3.775 |
| 14 seguintes | 112,5 MB | 3.351 |
| **Todos os 167 plugins** | **131,0 MB** | 4.043 |
| Todos, após correção do BetterSettings | **123,7 MB** | 3.873 |

**Custo real dos plugins: +10,8 MB para 167 plugins (+9,6%)**, não os +86 MB vistos na sessão longa.

### Hotspot encontrado: `BetterSettings.eagerLoad`

| BetterSettings | Heap | Nós |
|---|---:|---:|
| `eagerLoad: true` (padrão antigo) | 121,7 MB | 3.636 |
| `eagerLoad: false` | 112,6 MB | 3.345 |

A opção carrega antecipadamente o índice inteiro de Configurações (e os chunks de todas as seções) no
startup. Custo: **+9,1 MB e +291 nós de DOM**, para economizar apenas o atraso da primeira abertura do
menu. **Correção aplicada:** padrão agora é `false` (comportamento nativo do Discord). Continua ajustável
em Configurações → BetterSettings → "Removes the loading delay…".

### Caches “ilimitados” verificados

- `messageLogger`: histórico fica em IndexedDB, não no heap → sem vazamento.
- `messageLinkEmbeds`, `whoReacted`, `previewMessage`: crescem só com ação explícita do usuário e são
  pequenos; não há evidência de consumo relevante no uso normal. **Nenhum limite foi adicionado** para
  não mudar comportamento sem ganho medido.

## Fase 2b — Lazy loading de plugins desabilitados: medido e **rejeitado**

| Medição | Valor |
|---|---:|
| Parse do bundle inteiro do renderer | 22,6 ms |
| Parte de plugins (60,1% do código-fonte) | ≈ 13,6 ms |
| Startup total (`DOMContentLoaded`) | ~980 ms |

Ganho máximo teórico: **~1,4% do startup**, ao custo de transformar o carregamento em assíncrono, o que
pode quebrar a aplicação de patches (que precisa acontecer cedo) e a lista de plugins. Relação
ganho/risco desfavorável → **não implementado**, por decisão baseada em medição.

## Fase 2c — Rust/WASM no pipeline de imagens: medido e **rejeitado**

Alvo: `fakeNitro` (APNG → GIF), o único caminho com processamento em lote de verdade.
Medição **real** no renderer (stickers APNG públicos do Discord, 320×320, 11–50 quadros, `size=160`):

| Sticker | Quadros | Tempo real |
|---|---:|---:|
| Cheerful Choco – Sing | 12 | 49–113 ms |
| Cheerful Choco – On My Way | 11 | 43–78 ms |
| Cheerful Choco – Wave | 25 | 76–130 ms |
| Wumpus Beyond – Cursed | 50 | 363–391 ms |

≈ **7–8 ms por quadro**. Custo de CRC32 (JS) medido no mesmo pipeline: **2,7 ms por MB**.

Um kernel WASM pode dar 2–4× em `quantize`/`applyPalette`, ou seja **economizar ~50–250 ms por sticker
enviado**, uma vez por envio, num plugin **desligado por padrão**. Contra: um segundo algoritmo para
manter, um artefato `.wasm` no build e risco de divergência visual no GIF. Pela regra do projeto
(“nenhuma migração sem ganho comprovado”), **nenhum port Rust/WASM foi habilitado**.

> Observação: a primeira versão do microbenchmark usou uma imagem sintética com ~25 mil cores distintas e
> acusou 3,2 s/quadro. Isso era artefato do teste (o `quantize` do gifenc é O(bins²)); arte real de sticker
> tem poucas cores e custa ~7 ms/quadro. O benchmark de cores (`bench/image-bins-bench.cjs`) documenta a curva.

---

## Fase 3 — Runcord Performance Core (módulo nativo)

Módulo nativo em Rust carregado **obrigatoriamente** no processo principal do Electron, com o motor de
decisão, buffers de histórico e análise fora do heap do renderer. O renderer só coleta métricas que só
ele enxerga (heap JS, FPS, nós do DOM, caches registrados) e executa ações permitidas.

### Arquitetura

| Camada | Responsabilidade |
|---|---|
| `native/runcord-perf-core` (Rust, N-API) | Buffer de 300 amostras, percentis, regressão de heap (detecção de leak), classificação de severidade, planejamento de ações com cooldown/backoff, ranking de plugins e caches, métricas de SO por PID (CPU, RSS, threads, I/O de disco) |
| `src/main/perfCore.ts` | Carrega o `.node`, enriquece cada amostra com `app.getAppMetrics()`, expõe IPC, faz cache das métricas de SO a cada 5 s |
| `src/api/PerformanceCore.ts` | Amostragem de heap/DOM/FPS a cada 2 s, registro de caches, execução e validação das ações, reversão/backoff |
| `src/api/pluginMetrics.ts` | Tempo de `start()` e listeners Flux por plugin (instrumentação no `PluginManager`) |
| `Settings → Runcord → Performance` | Painel com métricas, processos Electron, plugins, caches e histórico de ações |

O renderer **não pode** carregar `.node` (sandbox), então tudo que é nativo roda no main e chega por IPC.

### Custo do próprio monitor (medido no Discord real, via CDP)

| Etapa | Antes | Depois |
|---|---:|---:|
| Custo por amostra (build + IPC + ingest + métricas de SO) | **4,28 ms** | **0,90 ms** |
| Cadência | 2 s | 2 s |
| Custo médio de CPU | ~0,21% de um núcleo | **~0,045% de um núcleo** (0,006% de 8 núcleos) |

A diferença veio de ler I/O de disco e threads (`sysinfo::refresh_processes`) a cada amostra; esses dados
mudam devagar, então agora são atualizados a cada 5 s e reaproveitados. CPU e memória de cada processo
continuam vindo do Electron a cada amostra (barato).

Memória do motor: 300 amostras × ~56 bytes ≈ **17 KB**, mais o histórico de ações — tudo em Rust, fora do
heap JS. O renderer não ganhou nenhum cache novo, então o heap medido não muda (variação < 1 MB).

### O que o motor faz hoje

| Ação | Quando | Reversível? |
|---|---|---|
| `trim-caches` | Crescimento de heap > 1,5 MB/min com r² > 0,5 **e** caches ≥ 2 MB ou ≥ 1500 entradas | Sim — caches repopulam sob demanda |
| `gc-hint` | Heap ≥ 90% do limite | Sim — só sugere GC se `global.gc` existir; senão é marcada como ineficaz |
| `throttle-sampling` | CPU sustentado ≥ 50% | Sim — volta a 2 s quando a severidade normaliza |
| `nothing` | Caso normal (o caso do usuário) | — |

Cada ação é medida antes/depois (`recordOutcome`). Se o ganho for < 0,5%, ela é marcada como **ineficaz**
e o cooldown dobra (até 16×), então o motor para de tentar em vez de insistir. Não há telemetria, não há
rede, não há escrita em disco e nenhuma função do Discord é alterada.

### Caches registrados (opt-in, nunca arbitrários)

O motor **não** vasculha objetos do Discord nem do Vencord: ele só mexe em caches que se registram via
`Runcord.Api.PerformanceCore.registerCache({ name, plugin, entries, bytes, trim })`.

| Cache | Plugin | Efeito do trim |
|---|---|---|
| `messageLinkEmbeds.messages` | MessageLinkEmbeds | Remove os previews mais antigos (recarregam ao rolar) |
| `whoReacted.reactions` | WhoReacted | Descarta listas de reações já buscadas (refetch ao abrir) |

Com a configuração padrão (8 plugins de API) nenhum cache é registrado, então `trim-caches` nunca dispara.

### Limitações assumidas (por segurança, não por falta de tempo)

- **GPU:** o Electron não expõe utilização de GPU; o painel mostra CPU/memória do processo de GPU. Ler
  contadores de fornecedor exigiria código específico por driver — fora do escopo seguro.
- **Re-renderizações do React / virtualização:** exigiria patchear componentes do Discord, o que muda
  comportamento e quebra com atualizações. Deliberadamente **não** implementado.
- **Timers/listeners globais:** contar timers exigiria interceptar `setTimeout` globalmente. Fora do escopo;
  listeners são contados apenas para plugins (Flux), que é dado real e barato.
- **Reversão de `trim-caches`:** o conteúdo descartado não é restaurado (é cache); o comportamento do plugin
  não muda, só o custo de recarregar. Se não houver ganho, o motor aprende e para de tentar.

### Verificação

| Verificação | Resultado |
|---|---|
| Testes do motor nativo (`pnpm native:test`) | **30 checks, 0 falhas** (severidade, leak, trim, outcome, cooldown, backoff, CPU/FPS, heap pressure, SO) |
| Carga real no Discord | módulo carregado, `available: true`, amostras a cada ~2,1 s, 41 amostras em ~90 s |
| `pnpm test` (build, standalone, web, lint, fmt, geração de plugins) | OK |
| Instalação | addon copiado para `%APPDATA%\Runcord\dist\native`, carregado pelo Discord |

---

## Próximos passos (maiores ganhos, exigem decisão)

1. ~~Memória dos plugins~~ **Feito:** 131,0 → 123,7 MB com todos os plugins; hotspot isolado e corrigido.
2. ~~Lazy loading de plugins desabilitados~~ **Avaliado:** ~13,6 ms de 980 ms (1,4%); rejeitado por risco.
3. ~~Rust/WASM no pipeline de imagens~~ **Avaliado:** 43–391 ms por sticker, plugin off por padrão; rejeitado.

O que sobra, se o objetivo for cortar mais:

- **Estado de runtime da sessão** (o que fazia o heap chegar a 228 MB): é cache do próprio Discord +
  plugins ativos. Agora o Performance Core mede isso continuamente e mostra no painel quais plugins e
  caches pesam; limitar a retenção muda UX e precisa de aprovação caso a caso.
- **Patcher** (varredura de módulos do Discord no boot): candidato real de startup, mas exige medição
  própria antes de qualquer mudança e tem alto risco de compatibilidade.

---

## Arquivos

- `native/runcord-perf-core/` — motor Rust (N-API): amostras, percentis, leak, severidade, ações
- `src/main/perfCore.ts` — carregamento do addon, métricas de processo e IPC
- `src/api/PerformanceCore.ts` — amostragem do renderer, registro de caches, execução das ações
- `src/api/pluginMetrics.ts` — tempo de start e listeners por plugin
- `src/components/settings/tabs/performance/` — painel de desempenho
- `src/utils/css.ts` — `classNameFactory`, `classNameToSelector`
- `src/utils/text.ts` — `wordsFromCamel`, `wordsFromPascal`, `formatDuration`
- `src/utils/misc.ts` — `classes`
- `src/plugins/betterSettings/index.tsx` — `eagerLoad` padrão `false`
- `scripts/build/buildWeb.mjs` — corrigido caminho do CSS do userscript
- `scripts/build/buildNative.mjs` — compila o Rust e publica `dist/native/runcord_perf_core.node`
- `bench/` — harness de baseline, teste diferencial, profiler do renderer, medição de heap por plugin,
  medição do pipeline de imagens, testes do motor nativo e driver do fast-anything
- `.oxlintrc.json` — `bench/` fora do lint (scripts de desenvolvimento)
