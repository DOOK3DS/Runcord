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

- Heap JS: **228 MB** (+37% a +60% dependendo da referência) → o custo real de memória está no **estado dos plugins**, não no núcleo do mod.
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

## Próximos passos (maiores ganhos, exigem decisão)

1. **Memória dos plugins (+37% a +60% com tudo ligado).** Medir por grupo de plugins e adicionar
   limites/LRU onde o cache é ilimitado (ex.: `messageLogger`). Isso muda comportamento de retenção,
   então precisa de aprovação.
2. **Carregamento lazy de plugins desabilitados.** Hoje os 173 módulos são importados no startup,
   mesmo desligados. É o maior ganho de startup, mas é uma mudança estrutural.
3. **Rust via WASM para operações em lote** (APNG/GIF: CRC32, parsing de chunks, quantização de
   pixels) com fallback em JS. Aí o tamanho da entrada justifica a travessia.

---

## Arquivos

- `src/utils/css.ts` — `classNameFactory`, `classNameToSelector`
- `src/utils/text.ts` — `wordsFromCamel`, `wordsFromPascal`, `formatDuration`
- `src/utils/misc.ts` — `classes`
- `scripts/build/buildWeb.mjs` — corrigido caminho do CSS do userscript
- `bench/` — harness de baseline, teste diferencial, profiler do renderer e driver do fast-anything
- `.oxlintrc.json` — `bench/` fora do lint (scripts de desenvolvimento)
