// "Importar textos": lê o documento da página de vendas (Markdown, como o Claude escreve) e monta os
// blocos do editor. O documento usa os nomes que aparecem no editor:
//
//   ## Bloco 1 · Abertura
//   *Estilo do visual: Imagem única · Fundo: Claro*      <- opções do bloco
//   *Obs.: …*                                            <- ignorado
//   **Título** _(máx. 200)_
//   Texto do título
//   **Itens**
//   - Item 1
//     - Título _(máx. 120)_: Texto
//
// templateText gera o modelo desse formato, para conversas sem acesso ao repositório.
import { emptyValue, stripKeys, ensureRequired } from "./document.js";
import { normalizeText } from "./fields.js";
import { plain } from "./richtext.js";

const isText = (f) => f.type === "text" || f.type === "textarea";
// Comparação de nomes: sem acento, maiúscula nem pontuação (✓ e ✗ contam: diferenciam os lados).
const norm = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9✓✗]+/g, " ").trim();
const ALIASES = { "aviso abaixo dos dois cartoes": "aviso abaixo do botao" };

function findField(fields, label) {
  const name = ALIASES[norm(label)] ?? norm(label);
  const short = (s) => norm(s.replace(/\([^)]*\)/g, ""));
  const all = Object.entries(fields);
  return all.find(([, f]) => norm(f.label) === name) ?? all.find(([, f]) => short(f.label) === short(label));
}

// "Bloco 4 · Apresentação (2): como funciona" -> "presentation".
function findType(heading, schema) {
  const name = norm(heading.replace(/^bloco\s*\d+\s*[·.:–—-]?\s*/i, "").split(/[(:]/)[0]);
  return Object.keys(schema.blocks).find((type) => {
    const { label } = schema.blocks[type];
    return [label, ...label.split("/")].some((l) => norm(l) === name);
  });
}

/* ---------- Texto -> blocos do documento ---------- */
// [{ heading, type, options: [[nome, valor]], fields: { nome: linhas | itens }, unknown }]
function parse(text, schema) {
  const blocks = [];
  let block = null, target = null, list = null; // target: linhas do campo atual; list: { field, items }
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (/^```/.test(line)) continue;
    const heading = /^#{1,4}\s+(.*)$/.exec(line);
    if (heading || /^(-{3,}|\*{3,})$/.test(line)) {
      target = list = null;
      if (!heading) continue;
      const type = findType(heading[1], schema);
      if (!type && !/^bloco\s*\d/i.test(heading[1])) { block = null; continue; } // título comum do documento
      block = { heading: heading[1], type, options: [], fields: {}, unknown: [] };
      blocks.push(block);
      continue;
    }
    if (!block?.type) continue;

    const bold = /^\*\*(.+?)\*\*:?\s*(_\([^)]*\)_)?:?\s*(.*)$/.exec(line);
    const found = bold && findField(schema.blocks[block.type].fields, bold[1]);
    if (found) {
      const [name, field] = found;
      list = field.type === "list" ? { field, items: [] } : null;
      target = list ? null : [bold[3]];
      block.fields[name] = list ? list.items : target;
      continue;
    }
    if (bold?.[2]) { block.unknown.push(bold[1]); target = list = null; continue; }

    if (list) {
      if (/^\s*[-*]\s+\**item\s*\d+/i.test(line)) { list.items.push({}); target = null; continue; }
      const sub = /^\s+[-*]\s+\**(.+?)\**(?:\s*_\([^)]*\)_)?\s*:\s*(.*)$/.exec(line);
      const item = sub && findField(list.field.item, sub[1]);
      if (item && list.items.length) { target = [sub[2]]; list.items.at(-1)[item[0]] = target; continue; }
      if (target) target.push(line.trim());
      continue;
    }
    if (target) { target.push(line); continue; }
    const options = /^\*([^*].*)\*$/.exec(line.trim());
    if (options && !/^obs/i.test(options[1])) {
      for (const part of options[1].split(/\s+·\s+|\.\s+(?=[A-ZÀ-Ú][^:.]*:)/)) {
        const at = part.indexOf(":");
        if (at > 0) block.options.push([part.slice(0, at).trim(), part.slice(at + 1).trim()]);
      }
    }
  }
  return blocks;
}

/* ---------- Blocos do documento -> blocos da página ---------- */
const baseName = (name) => (name || "").toLowerCase().replace(/\.[a-z0-9]+$/, "");

function readValue(raw, field, old, where, ctx) {
  const lines = raw.join("\n").trim();
  const value = /^\(?vazio\)?$/i.test(lines) ? "" : lines;
  if (isText(field)) {
    const text = normalizeText(value, field.type === "textarea").trim().replace(/\*\*(.+?)\*\*/g, "[b]$1[/b]");
    const length = plain(text).length;
    if (length > field.max) ctx.notes.push(`${where}: tem ${length} caracteres e o limite é ${field.max}. Encurte antes de salvar.`);
    if (/\[[^\]]{15,}\]/.test(text)) ctx.notes.push(`${where}: tem um trecho entre colchetes para você preencher.`);
    return text;
  }
  if (!value) return old;
  if (field.type === "url") return value;
  if (field.type === "bool") return /^(sim|ligado|true|mostrar)/i.test(value);
  if (field.type === "image") {
    const file = /[^\s/\\]+\.(?:png|jpe?g|webp|avif)/i.exec(value)?.[0];
    const found = file && ctx.media.find((m) => baseName(m.original_name) === baseName(file));
    if (!found) ctx.notes.push(`${where}: escolha a imagem${file ? ` (${file} não está na biblioteca)` : ""}.`);
    return found ? found.id : old;
  }
  const options = field.type === "icon"
    ? Object.entries(ctx.schema.icons).map(([key, icon]) => [key, icon.label]) : Object.entries(field.options);
  const name = norm(value);
  const match = options.find(([key, label]) => key === value.toLowerCase() || norm(label) === name)
    ?? (field.type === "choice" && name ? options.find(([, label]) => norm(label).startsWith(name) || name.startsWith(norm(label))) : null);
  if (!match) ctx.notes.push(`${where}: “${value}” não é uma opção do editor.`);
  return match ? match[0] : old;
}

// Texto que o documento não traz fica vazio (não sobra texto do modelo padrão). Imagens, links e
// opções que ele não traz continuam como estavam na página.
function buildBlock(entry, old, index, ctx) {
  const { fields, label } = ctx.schema.blocks[entry.type];
  const where = `Bloco ${index + 1} (${label})`;
  const out = { type: entry.type, ...stripKeys(emptyValue(fields)), ...old };
  for (const [name, value] of entry.options) {
    const found = Object.entries(fields).filter(([, f]) => f.type === "choice" || f.type === "bool");
    const field = found.find(([, f]) => norm(f.label) === norm(name)) ?? found.find(([, f]) => norm(f.label).includes(norm(name)));
    if (field) out[field[0]] = readValue([value], field[1], out[field[0]], `${where} › ${name}`, ctx);
    else ctx.notes.push(`${where}: a opção “${name}” não existe neste bloco.`);
  }
  for (const [name, field] of Object.entries(fields)) {
    const value = entry.fields[name], at = `${where} › ${field.label}`;
    if (field.type === "list") {
      const keeps = Object.values(field.item).some((f) => f.type === "image" || f.type === "url");
      if (!value) { if (!keeps) out[name] = []; continue; }
      if (value.length > field.max) ctx.notes.push(`${at}: tem ${value.length} itens e o limite é ${field.max}. Remova alguns antes de salvar.`);
      out[name] = value.map((item, i) => {
        const result = { ...stripKeys(emptyValue(field.item)), ...old?.[name]?.[i] };
        for (const [key, f] of Object.entries(field.item)) {
          if (item[key]) result[key] = readValue(item[key], f, result[key], `${at} › item ${i + 1} › ${f.label}`, ctx);
          else if (isText(f)) result[key] = "";
        }
        return result;
      });
    } else if (value) out[name] = readValue(value, field, out[name], at, ctx);
    else if (isText(field)) out[name] = "";
  }
  entry.unknown.forEach((name) => ctx.notes.push(`${where}: o campo “${name}” não existe neste bloco.`));
  return out;
}

// Documento -> { error } ou { sections (sem _key), names, removed, notes }.
// O documento é a página inteira, na ordem dele. Cada bloco aproveita as imagens do bloco do mesmo
// tipo que já está na página (o 1º com o 1º, o 2º com o 2º…). Blocos salvos nunca mudam nem saem.
export function importText(text, { sections, schema, media }) {
  const entries = parse(text, schema);
  if (!entries.some((e) => e.type)) return { error: "Não encontrei blocos neste texto. Cada bloco começa com um título como “## Bloco 1 · Abertura”." };
  const ctx = { schema, media, notes: [] };
  const rest = stripKeys(sections).map((block, position) => ({ block, position }));
  const out = [];
  for (const entry of entries) {
    if (!entry.type) { ctx.notes.push(`“${entry.heading}”: este tipo de bloco não existe e ficou de fora.`); continue; }
    const at = rest.findIndex(({ block }) => block.type === entry.type);
    const old = at < 0 ? null : rest.splice(at, 1)[0].block;
    if (old?.shared) ctx.notes.push(`Bloco ${out.length + 1} (${schema.blocks[entry.type].label}): é um bloco salvo e ficou como estava.`);
    out.push(old?.shared ? old : buildBlock(entry, old, out.length, ctx));
  }
  for (const { block, position } of rest) if (block.shared) out.splice(Math.min(position, out.length), 0, block);
  const label = (block) => schema.blocks[block.type]?.label ?? block.type;
  const result = ensureRequired(out, schema);
  if (result.length > out.length) ctx.notes.push("O documento não tem a Oferta final, que é obrigatória: entrou a do modelo padrão.");
  if (result.length > schema.maxBlocks) return { error: `A página ficaria com ${result.length} blocos e o limite é ${schema.maxBlocks}.` };
  return {
    sections: result, names: result.map(label), notes: ctx.notes,
    removed: rest.filter(({ block }) => !block.shared).map(({ block }) => label(block)),
  };
}

/* ---------- Modelo para o Claude ---------- */
// Exemplo preenchido (recuado: é só ilustração dentro do modelo).
const EXAMPLE = `
## Bloco 1 · Abertura
*Disposição: Opção 2 (texto à esquerda, imagem à direita) · Estilo do visual: Imagem única*
*Obs.: a imagem pode ser uma composição com a capa e a planilha.*

**Título** _(máx. 200)_
Organize suas finanças em 15 minutos por semana

**Lista de pontos (com ícone)**

- Item 1
  - Ícone: calc
  - Texto _(máx. 100)_: Planilha pronta para usar
- Item 2
  - Ícone: book
  - Texto _(máx. 100)_: Guia direto ao ponto

**Texto do botão** _(máx. 60)_
Quero começar

**Imagem principal**
abertura.png

---`.trim().split("\n").map((line) => (line ? `    ${line}` : "")).join("\n");

export function templateText(schema) {
  const max = (f) => (f.max && !["list", "url"].includes(f.type) ? ` _(máx. ${f.max})_` : "");
  const options = (f) => Object.values(f.options).join(" | ");
  const kind = (f) => ({ textarea: "texto, pode ter parágrafos", icon: "nome de um ícone da lista", image: "nome do arquivo da imagem",
    url: "endereço", choice: f.options && options(f) }[f.type] ?? "texto de uma linha");
  const isOption = (f) => f.type === "choice" || f.type === "bool";
  const blocks = Object.values(schema.blocks).map((def, i) => {
    // Indicações entre colchetes: quando o campo vale, tamanho da imagem e dicas do editor.
    const info = (f, first = "") => {
      const rule = f.showIf && def.fields[f.showIf.field];
      const parts = [first, rule && `só com ${rule.label}: ${f.showIf.in.map((v) => rule.options[v]).join(" ou ")}`,
        f.size && `${f.size}${f.tip ? `, ${f.tip}` : ""}`, f.help?.replace(/\.$/, ""), f.placeholder && `sugestão: ${f.placeholder}`].filter(Boolean);
      return parts.length ? ` [${parts.join("; ")}]` : "";
    };
    const all = Object.values(def.fields);
    const head = all.filter(isOption).map((f) => `${f.label}: ${f.type === "bool" ? "ligado | desligado" : options(f)}`);
    const notes = [def.help, ...all.filter((f) => isOption(f) && (f.help || f.showIf)).map((f) => `${f.label}${info(f)}`)];
    const body = all.filter((f) => !isOption(f)).map((f) => (f.type === "list"
      ? `**${f.label}**\n\n- Item 1${info(f, `até ${f.max} itens`)}\n${Object.values(f.item).map((x) => `  - ${x.label}${max(x)}: ${kind(x)}${info(x)}`).join("\n")}`
      : `**${f.label}**${max(f)}  \n${kind(f)}${info(f)}`));
    return `## Bloco ${i + 1} · ${def.label}\n${head.length ? `*${head.join(" · ")}*  \n` : ""}${notes.map((n) => `*Obs.: ${n}*  `).join("\n")}\n\n${body.join("\n\n")}`;
  });
  return `# Modelo de página de vendas

Este arquivo descreve todos os blocos, campos e opções do editor de páginas de vendas. Quando eu pedir uma página, gere um arquivo .md neste formato. Eu importo o arquivo no editor, que reconhece os blocos e os campos pelo nome.

## Antes de escrever

Confira se você tem: o que é o produto e o que vem nele, para quem é, preço e ofertas, bônus, garantia, quem assina e quais imagens existem. Pergunte o que faltar. Não invente depoimentos, números, credenciais, prazos nem garantias.

## Regras do arquivo

- Escreva em português do Brasil e entregue a página inteira em um arquivo .md (ou em um único bloco de código), com os blocos na ordem em que aparecem na página.
- Comece cada bloco com "## Bloco N · Nome" e separe os blocos com "---".
- Copie os nomes dos blocos, campos e opções exatamente como estão aqui.
- Um tipo de bloco pode se repetir, mudar de posição ou ficar de fora. Só a Oferta final é obrigatória. Use no máximo ${schema.maxBlocks} blocos.
- Onde houver opções separadas por "|", escolha uma.
- Deixe de fora os campos que não usar. Campo ausente fica vazio na página.
- Respeite o limite de caracteres (máx.) e de itens.
- O que está entre colchetes neste modelo é explicação para você: não copie.
- Nas imagens, escreva só o nome do arquivo. Se ele já estiver na biblioteca do site, a imagem entra sozinha.
- Para deixar um recado sobre um bloco, use uma linha "*Obs.: …*" logo abaixo do título dele. Ela não vai para a página.
- Use texto simples, sem HTML. Para negrito, use **assim**.
- O preço e o link de compra vêm do cadastro do produto, não deste arquivo.

## Exemplo de bloco preenchido

No arquivo final, escreva sem o recuo:

${EXAMPLE}

## Ícones disponíveis

Use o nome que vem antes dos parênteses.

${(schema.iconGroups ?? [["Todos", Object.keys(schema.icons)]]).map(([label, keys]) =>
    `- ${label}: ${keys.map((key) => `${key} (${schema.icons[key].label})`).join(", ")}`).join("\n")}

---

# Blocos disponíveis

A numeração abaixo é só desta lista.

${blocks.join("\n\n---\n\n")}
`;
}
