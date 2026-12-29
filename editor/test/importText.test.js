// Testes de "Importar textos" com o esquema de blocos REAL do servidor. Rodar: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { importText, templateText } from "../src/state/importText.js";

const server = createRequire(import.meta.url)("../../server/sales/blocks.js");
const schema = { blocks: server.BLOCKS, icons: server.ICONS, iconGroups: server.ICON_GROUPS, maxBlocks: server.MAX_BLOCKS, defaultSections: server.defaultSections() };
const IMG = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const media = [{ id: IMG(1), original_name: "Planilha-tela.webp" }];
const run = (text, sections = []) => importText(text, { sections, schema, media });
const valid = (sections) => assert.equal(server.validateSections(sections).error, undefined);

const DOC = `# Landing
Texto solto **antes** dos blocos.
## Bloco 1 · Abertura
*Disposição: Opção 2 (texto à esquerda, imagem à direita) · Estilo do visual: Imagem única*  
*Obs.: não vai para a página.*

**Título** _(máx. 200)_  
Um título **forte**

**Subtítulo** _(máx. 600)_  
Primeiro parágrafo.

Segundo parágrafo.

**Lista de pontos (com ícone)**

- Item 1
  - Ícone: calc
  - Texto _(máx. 100)_: Prazo: dia 10

---
## Bloco 2 · Demonstração
*Estilo: Abas · Fundo: Claro*

**Itens**

- Item 1
  - Nome da aba _(máx. 30)_: Planilha
  - Imagem: planilha-tela.png (1500 × 1000)
- Item 2
  - Nome da aba _(máx. 30)_: Guia
  - Imagem: capa.png

---
## Bloco 3 · Comparação
**Título do lado ✗** _(máx. 80)_  
Antes
**Título do lado ✓** _(máx. 80)_  
Depois

## Bloco 4 · Quem somos
*Fundo: Escuro. Botão de compra: ligado*

**Biografia** _(máx. 1500)_  
[Escreva aqui quem está por trás do produto]

## Bloco 5 · Oferta final
*Estilo: Oferta dupla*

**Aviso abaixo dos dois cartões** _(máx. 160)_  
Aviso

**Melhor opção: título** _(máx. 80)_  
Kit + bônus
`;

test("preenche blocos, opções, listas e imagens pelo nome", () => {
  const r = run(DOC);
  const [hero, demo, compare, author, offer] = r.sections;
  assert.deepEqual(r.sections.map((b) => b.type), ["hero", "demo", "compare", "author", "offer"]);
  assert.equal(hero.layout, "split");
  assert.equal(hero.title, "Um título [b]forte[/b]");
  assert.equal(hero.lead, "Primeiro parágrafo.\n\nSegundo parágrafo.");
  assert.deepEqual(hero.bullets, [{ icon: "calc", text: "Prazo: dia 10" }]);
  assert.deepEqual([demo.style, demo.background, demo.items[0].image, demo.items[1].image], ["tabs", "light", IMG(1), null]);
  assert.deepEqual([compare.left_title, compare.right_title], ["Antes", "Depois"]);
  assert.deepEqual([author.background, author.show_cta], ["dark", true]);
  assert.deepEqual([offer.style, offer.note, offer.special_title], ["double", "Aviso", "Kit + bônus"]);
  assert.equal(r.notes.length, 2); // imagem que falta e trecho a preencher
  valid(r.sections);
});

test("mantém imagens, links e blocos salvos da página, sem sobrar texto antigo", () => {
  const { sections } = server.validateSections([
    { type: "timer", shared: IMG(8) },
    { type: "hero", title: "Antigo", note: "Antiga", image: IMG(2) },
    { type: "faq", title: "Sai" },
    { type: "author", links: [{ label: "Site", url: "https://x.com" }] },
    { type: "offer" },
  ]);
  const r = run(DOC, sections);
  assert.deepEqual(r.sections[0], sections[0]);
  assert.deepEqual([r.sections[1].image, r.sections[1].note], [IMG(2), ""]);
  assert.equal(r.sections[4].links.length, 1);
  assert.deepEqual(r.removed, ["Perguntas frequentes"]);
  valid(r.sections);
});

test("avisa sobre limite, campo e bloco desconhecidos; texto sem blocos dá erro", () => {
  const r = run(`## Bloco 1 · Abertura\n**Título** _(máx. 200)_\n${"x".repeat(201)}\n**Inventado** _(máx. 9)_\na\n## Bloco 2 · Mapa\n`);
  assert.equal(r.notes.length, 4); // limite, campo, bloco e a Oferta final que faltava
  assert.equal(r.sections.at(-1).type, "offer");
  assert.match(run("Olá").error, /Não encontrei blocos/);
});

test("todos os blocos e campos do modelo são reconhecidos", () => {
  const r = run(templateText(schema));
  assert.deepEqual(r.sections.map((b) => b.type), Object.keys(server.BLOCKS));
  assert.deepEqual(r.notes.filter((n) => /não existe/.test(n)), []);
});
