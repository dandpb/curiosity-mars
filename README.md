# Curiosity on Mars

Cena 3D interativa do rover Curiosity em Marte, entregue em um único arquivo HTML autossuficiente: three.js embutido, zero requisições externas.

## Demo online

**▶ [Abrir a cena no navegador](https://1qh6qb1brpzwq.space.mcode.io)**

<https://1qh6qb1brpzwq.space.mcode.io>

Não precisa instalar nada: a página abre direto, com three.js embutido e sem requisições externas.

## O que há na cena

- Terreno marciano procedural com laje, seixos e sombras
- Rover com rocker-bogie cinemático: as seis rodas acompanham o relevo
- Mastro com câmera, braço robótico com cinemática inversa fechada e torre com cinco instrumentos
- Replay determinístico da perfuração
- Interface de peças e rótulos, presets de câmera e telemetria
- Modo embutível em iframe

## Como abrir

Abra `dist/curiosity-mars.html` no navegador (duplo clique). Não precisa de servidor nem de internet.

## Parâmetros de URL

- `?embed` — modo embutido, sem a moldura da interface
- `?ui=0` — esconde a interface
- `?view=` com `overview`, `wheels`, `suspension`, `mast`, `arm`, `drill`, `deck`, `slope` ou `horizon` — começa numa vista específica
- `?autoplay` — inicia a sequência animada
- `?test` — expõe os hooks de teste em `window.__CURIOSITY__`

Exemplo: `dist/curiosity-mars.html?embed&view=drill`

## Desenvolvimento

```bash
npm install
npm run build     # empacota src/ em dist/curiosity-mars.html
npm test          # 52 verificações automatizadas
npm run smoke     # verificação rápida com captura de tela
```

Os testes usam `playwright-core` com um Chromium local. O caminho do executável está em `test/smoke.mjs` (`EXE`) e pode ser trocado pela variável de ambiente `CHROME`.

Para regenerar as imagens de referência: `npm test -- --update-golden`.

## Estrutura

- `src/` — código-fonte (`main.js`, `rover.js`, `arm.js`, `mast.js`, `terrain.js`, `textures.js`, `sky.js`, `driver.js`, `planner.js`, `sequence.js`, `fx.js`, `noise.js`, `ui.js`, `index.html`)
- `build.mjs` — empacota `src/main.js` com three.js e injeta em `src/index.html`
- `dist/curiosity-mars.html` — o entregável
- `test/run.mjs` — suíte de verificações; `test/smoke.mjs` — lançamento do navegador
- `test/golden/` — imagens de referência do guardião visual

## Limitações conhecidas

- As imagens de referência ainda divergem de um carregamento limpo em algumas vistas (até 27,7% dos pixels em `wheels`); capturar em página própria, por `?view=`, resolveria.
- O guardião visual ficou menos sensível a mudanças sutis de material depois do desfoque 3×3.
- O corpo da broca é uma caixa lisa, sem detalhe.
- No close-up da broca, ferramentas vizinhas invadem o quadro.

## Licença

Nenhuma licença definida para este projeto. O three.js (MIT, © autores do three.js) está embutido no arquivo gerado.
