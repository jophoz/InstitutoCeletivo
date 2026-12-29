// Editor da página de vendas (React). A própria página é o editor: textos editados direto nela,
// "+" para inserir blocos e uma barra flutuante no bloco selecionado (ver Preview, CanvasEditing e
// CanvasOverlay). Um painel lateral abre sob demanda para o que não se edita na página (imagens,
// ícones, itens de lista), a visão geral dos blocos e as cores.
// Este arquivo coordena: carregamento, estado da página, seleção, salvar e publicar.
//
// Dois modos, com o mesmo editor:
//   página      (pagina.html?id=<produto>)  -> a página de vendas inteira; salvar rascunho e publicar
//   bloco salvo (pagina.html?bloco=<id>)    -> um bloco salvo sozinho (aba Blocos salvos): sem
//                inserir/mover/remover blocos nem cores; "Salvar" muda todas as páginas que o usam.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { EditorContext } from "./state/context.js";
import { withKeys, stripKeys, carryKeys, newBlock, duplicateBlock, emptyValue, getIn, hasText, canRemoveBlock, ensureRequired, usedByStyle, blockDef } from "./state/document.js";
import { historyReducer, initialHistory } from "./state/history.js";
import { PRODUCT_STATUS, sizeHint } from "./labels.js";
import { TopBar, SharedTopBar, ToolDock, PublishBadge, SharedBadge, publishState } from "./components/EditorHeader.jsx";
import { StartScreen, UnsupportedNotice } from "./components/StartScreen.jsx";
import { BlockList } from "./components/BlockList.jsx";
import { BlockPicker } from "./components/BlockPicker.jsx";
import { IconMenu } from "./components/IconMenu.jsx";
import { ThemePicker, resolveTheme } from "./components/ThemePicker.jsx";
import { ProductSettingsNote } from "./components/ProductSettingsNote.jsx";
import { SidePanel } from "./components/SidePanel.jsx";
import { ImportText } from "./components/ImportText.jsx";
import { Preview } from "./components/Preview.jsx";
import { SharedNameField } from "./components/SharedBlock.jsx";

const api = (...args) => window.Admin.api(...args);
// Caminho completo de um campo clicado na página: bloco 2, "items.0.icon" -> ["sections", 2, "items", 0, "icon"].
// Definição do campo de imagem no esquema a partir do caminho dentro do bloco ("items.2.photo").
const imageFieldDef = (schema, block, field) => field.split(".").filter((p) => !/^\d+$/.test(p))
  .reduce((def, part) => (def?.item ?? def?.fields)?.[part], schema.blocks[block?.type]);
// Bloco salvo -> documento do editor: o bloco (com os campos locais, como o fundo, no padrão) e o nome.
function sharedDoc(saved, schema, theme) {
  const def = blockDef(schema, saved.type);
  const local = Object.fromEntries((schema.shareable[saved.type] || []).map((n) => [n, def.fields[n].default ?? ""]));
  return { name: saved.name, sections: [{ type: saved.type, ...saved.data, ...local }], theme: theme || resolveTheme(null, schema) };
}
// Documento -> corpo do PUT /shared-blocks/:id (sem tipo, campos locais e chaves do editor).
function sharedBody(doc, schema) {
  const { type, ...content } = stripKeys(doc.sections[0]);
  for (const name of schema.shareable[type] || []) delete content[name];
  return { name: doc.name, data: content };
}

const fieldPath = ({ index, field }) => ["sections", index, ...field.split(".").map((p) => (/^\d+$/.test(p) ? Number(p) : p))];

export default function App({ productId, sharedId }) {
  const isShared = !productId && !!sharedId;
  const [boot, setBoot] = useState({ status: "loading" });  // loading | error | ready
  // Estado da página com histórico (desfazer/refazer). Ver state/history.js.
  const [history, rawDispatch] = useReducer(historyReducer, initialHistory);
  const doc = history.doc;
  const dirty = history.doc !== history.saved; // compara com a versão salva no servidor
  // Cada alteração leva o horário: o histórico junta digitação contínua num passo só.
  const dispatch = useCallback((action) => rawDispatch({ ...action, time: Date.now() }), []);
  const undo = useCallback(() => rawDispatch({ type: "undo" }), []);
  const redo = useCallback(() => rawDispatch({ type: "redo" }), []);
  const [page, setPage] = useState(null);                    // página como está GRAVADA
  const [sharedInfo, setSharedInfo] = useState(null);         // modo bloco salvo: o bloco como está gravado (uso, data)
  const [media, setMedia] = useState(() => new Map());
  const [sharedList, setSharedList] = useState([]);           // blocos salvos (aba "Blocos salvos")
  const [open, setOpen] = useState(() => new Set());         // cartões abertos no painel Estrutura
  const [selected, setSelected] = useState({ key: null, from: null });
  const [panel, setPanel] = useState(null);                   // null | "block" | "structure" | "page"
  const [device, setDevice] = useState("desktop");
  const [message, setMessage] = useState({ text: "", kind: "" });
  const [saving, setSaving] = useState(false); // false, "Salvando…" ou "Publicando…" (aparece no selo de baixo)
  const [hovered, setHovered] = useState(null);               // cartão sob o mouse (destaca na página)
  const [visible, setVisible] = useState(null);               // índices que aparecem na página (da prévia)
  const [picker, setPicker] = useState(null);                 // { index, anchor } onde inserir (null = fechado)
  const [iconPick, setIconPick] = useState(null);             // { index, field, anchor } ícone clicado na página
  const [importing, setImporting] = useState(false);          // diálogo "Importar textos"
  const pendingFocus = useRef(null);
  const reveal = useRef(null);                                // bloco a mostrar quando a página redesenhar

  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  /* ---------- Integração com o resto do painel (common.js) ---------- */
  useEffect(() => {
    window.Admin.hasUnsavedChanges = () => dirtyRef.current; // proteção dos links internos e do "Sair"
    const onBeforeUnload = (e) => { if (dirtyRef.current && !window.Admin.leaving) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  // Atalhos: Ctrl+Z desfaz; Ctrl+Shift+Z ou Ctrl+Y refaz; Ctrl+S salva o rascunho (Cmd no Mac).
  // Valem também dentro dos campos de texto: o histórico do editor substitui o do navegador.
  // (Dentro da página, CanvasEditing repassa as mesmas teclas.)
  const saveRef = useRef(null);
  useEffect(() => {
    function onKeyDown(e) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (document.querySelector("dialog[open]")) return; // diálogo aberto: não mexe na página por baixo
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
      else if ((key === "z" && e.shiftKey) || key === "y") { e.preventDefault(); redo(); }
      else if (key === "s") { e.preventDefault(); saveRef.current?.(); }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [undo, redo]);

  // Foco depois de redesenhar (ex.: ao mover um bloco no painel, o foco volta ao botão usado).
  const focusLater = useCallback((selector) => { pendingFocus.current = selector; }, []);
  useEffect(() => {
    if (!pendingFocus.current) return;
    const target = document.querySelector(pendingFocus.current);
    pendingFocus.current = null;
    if (target) target.focus();
  });

  /* ---------- Carregamento ---------- */
  useEffect(() => {
    (async () => {
      try {
        await window.Admin.requireSession();
        if (isShared) {
          const [saved, schema, library] = await Promise.all([
            api(`/shared-blocks/${encodeURIComponent(sharedId)}`), api("/sales-blocks"), api("/media"),
          ]);
          setMedia(new Map(library.map((m) => [m.id, m])));
          setSharedInfo(saved);
          document.title = `Bloco salvo: ${saved.name} — Painel administrativo`;
          const base = sharedDoc(saved, schema);
          const loaded = { ...base, sections: withKeys(base.sections, schema) };
          dispatch({ type: "load", doc: loaded });
          setSelected({ key: loaded.sections[0]._key, from: "canvas" }); // já vem selecionado (barra e painel prontos)
          setBoot({ status: "ready", product: null, schema });
          return;
        }
        if (!productId) throw new Error("Produto não informado.");
        const [product, saved, schema, library, sharedBlocks] = await Promise.all([
          api(`/products/${encodeURIComponent(productId)}`),
          api(`/products/${encodeURIComponent(productId)}/sales-page`),
          api("/sales-blocks"),
          api("/media"),
          api("/shared-blocks"),
        ]);
        setMedia(new Map(library.map((m) => [m.id, m])));
        setSharedList(sharedBlocks);
        setPage(saved);
        document.title = `Página de vendas: ${product.title} — Painel administrativo`;
        if (saved) {
          dispatch({ type: "load", doc: {
            sections: withKeys(ensureRequired(saved.sections, schema), schema),
            theme: resolveTheme(saved.theme, schema),
          } });
        }
        setBoot({ status: "ready", product, schema });
      } catch (err) {
        setBoot({ status: "error", text: err.message });
      }
    })();
  }, [productId, sharedId]); // eslint-disable-line react-hooks/exhaustive-deps

  const schema = boot.schema;
  const product = boot.product;
  const sections = doc?.sections || [];
  const selectedIndex = selected.key ? sections.findIndex((b) => b._key === selected.key) : -1;
  const full = schema ? sections.length >= schema.maxBlocks : true;

  // O que vai para a pré-visualização (sem _key).
  const previewPayload = useMemo(() => doc && stripKeys({
    sections: doc.sections, theme: doc.theme,
  }), [doc?.sections, doc?.theme]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- Edição direta na página ----------
     Texto digitado na página já está na tela: não redesenha a moldura a cada letra (o cursor
     pularia). renderKey muda em todas as outras alterações e quando se sai da edição de texto. */
  const [renderKey, setRenderKey] = useState(0);
  const fromCanvas = useRef(false);   // a última alteração veio da digitação na página?
  const canvasPending = useRef(false); // há texto digitado na página ainda não redesenhado?
  useEffect(() => {
    if (!previewPayload) return;
    if (fromCanvas.current) { fromCanvas.current = false; canvasPending.current = true; return; }
    canvasPending.current = false;
    setRenderKey((k) => k + 1);
  }, [previewPayload]);

  const select = (key, from) => setSelected({ key, from });

  // Ações chamadas de dentro da página (CanvasEditing e CanvasOverlay).
  const canvas = {
    schema, sections, undo, redo,
    single: isShared, // bloco salvo: sem inserir, mover, duplicar nem remover blocos
    // Largura (na tela) ocupada à direita pela janela flutuante aberta: os controles da página desviam dela.
    // (Mesmas medidas do .floating-panel em editor.css: largura até 460 px, a 16 px da borda.)
    panelInset: panel ? Math.min(460, window.innerWidth - 32) + 16 + 8 : 0,
    save: () => saveRef.current?.(),
    edit(path, value) {
      fromCanvas.current = true;
      dispatch({ type: "set", path, value, merge: true });
    },
    select: (index) => revealBlock(index, "canvas"),
    deselect: () => select(null, null),
    leave() {
      if (!canvasPending.current) return;
      canvasPending.current = false;
      setRenderKey((k) => k + 1);
    },
    takeReveal() { const r = reveal.current; reveal.current = null; return r; },
    move(index, delta) {
      if (isShared) return;
      dispatch({ type: "move", path: ["sections"], from: index, to: index + delta });
      reveal.current = { index: index + delta, edit: false };
    },
    duplicate(index) {
      if (full || isShared) return;
      const copy = duplicateBlock(sections[index], schema);
      dispatch({ type: "insert", path: ["sections"], index: index + 1, value: copy });
      select(copy._key, "canvas");
      reveal.current = { index: index + 1, edit: false };
    },
    canRemove: (index) => !isShared && canRemoveBlock(sections, index),
    remove: (index) => canvas.canRemove(index) && removeBlock(index),
    configure(index) {
      select(sections[index]._key, "canvas");
      setPanel("block");
    },
    insert(index, anchor) {
      if (!full && !isShared) setPicker({ index, anchor });
    },
    // Clique num ícone da página: seleciona o bloco e abre a lista de ícones junto dele.
    pickIcon(index, field, anchor) {
      if (!sections[index]) return;
      revealBlock(index, "canvas");
      setIconPick({ index, field, anchor });
    },
    // Clique numa imagem da página (ou no espaço vazio dela): escolhe na biblioteca (ou envia nova).
    async pickImage(index, field) {
      if (!sections[index]) return;
      revealBlock(index, "canvas");
      const path = fieldPath({ index, field });
      const chosen = await window.Admin.pickImage({ currentId: getIn(doc, path), hint: sizeHint(imageFieldDef(schema, sections[index], field)) });
      if (!chosen) return;
      setMedia((prev) => new Map(prev).set(chosen.id, chosen));
      dispatch({ type: "set", path, value: chosen.id });
    },
    // Imagem da página que pode ser removida (o campo vira vazio)? Não vale para as obrigatórias
    // (no carrossel, o botão nem aparece: lá se remove o slide inteiro, pelo × dele).
    canRemoveImage(index, field) {
      const def = imageFieldDef(schema, sections[index], field);
      return def?.type === "image" && !def.required;
    },
    // Botão "Remover imagem" sobre a imagem: o espaço volta a ficar vazio (Ctrl+Z desfaz).
    removeImage(index, field) {
      if (!canvas.canRemoveImage(index, field)) return;
      revealBlock(index, "canvas");
      dispatch({ type: "set", path: fieldPath({ index, field }), value: null });
    },
    // "Adicionar imagem" no fim do carrossel: a imagem escolhida vira um item novo da lista.
    async addImage(index, list) {
      const block = sections[index];
      const field = block && blockDef(schema, block.type).fields[list];
      if (field?.type !== "list" || block[list].length >= field.max) return;
      revealBlock(index, "canvas");
      const [name, imageDef] = Object.entries(field.item).find(([, f]) => f.type === "image");
      const chosen = await window.Admin.pickImage({ hint: sizeHint(imageDef) });
      if (!chosen) return;
      setMedia((prev) => new Map(prev).set(chosen.id, chosen));
      dispatch({ type: "insert", path: ["sections", index, list], value: { ...emptyValue(field.item), [name]: chosen.id } });
    },
    // "+ Adicionar …" no fim de uma lista da página: item novo no fim, já com o cursor no 1º texto.
    addItem(index, list) {
      const block = sections[index];
      const field = block && blockDef(schema, block.type).fields[list];
      if (field?.type !== "list" || block[list].length >= field.max) return;
      revealBlock(index, "canvas");
      dispatch({ type: "insert", path: ["sections", index, list], value: emptyValue(field.item) });
      const first = Object.entries(field.item).find(([, f]) => (f.type === "text" || f.type === "textarea") && usedByStyle(f, block, schema));
      reveal.current = { index, edit: true, field: first && `${list}.${block[list].length}.${first[0]}` };
    },
    // × num item da página. Com texto digitado, pede confirmação (como no painel); Ctrl+Z desfaz.
    async removeItem(index, item) {
      const [list, n] = item.split(".");
      const block = sections[index];
      const value = block?.[list]?.[Number(n)];
      if (!value) return;
      revealBlock(index, "canvas");
      const field = blockDef(schema, block.type).fields[list];
      if (!field) return;
      if (hasText(value, field.item) &&!(await window.Admin.confirm({
        title: `Remover ${field.noun} ${Number(n) + 1}?`, text: "O texto será perdido.", action: "Remover", danger: true,
      }))) return;
      dispatch({ type: "remove", path: ["sections", index, list], index: Number(n) });
    },
  };

  const context = useMemo(() => ({
    dispatch, schema, media, focusLater, isShared,
    addMedia: (m) => setMedia((prev) => new Map(prev).set(m.id, m)),
    shared: { list: sharedList, add: (b) => setSharedList((prev) => [...prev, b]) },
  }), [dispatch, schema, media, focusLater, sharedList, isShared]);

  /* ---------- Seleção ---------- */
  // Cartão aberto/fechado no painel Estrutura. Abrir seleciona o bloco e rola a página até ele.
  function toggle(key) {
    const opening = !open.has(key);
    setOpen((prev) => {
      const next = new Set(prev);
      if (opening) next.add(key); else next.delete(key);
      return next;
    });
    if (opening) select(key, "editor");
  }

  // Seleciona um bloco a partir da página ("canvas": clicou num texto; "preview": clicou na seção)
  // ou de um erro do servidor ("error": abre o painel no bloco e rola a página até ele).
  // Com o painel Estrutura aberto, o cartão correspondente é aberto e mostrado (sem tirar o foco).
  function revealBlock(index, from) {
    const block = sections[index];
    if (!block) return;
    if (from === "error") setPanel("block");
    if (from === "canvas" && selected.key === block._key) return; // outro texto do mesmo bloco
    select(block._key, from === "error" ? "editor" : "canvas");
    if (panel === "structure") {
      setOpen((prev) => new Set(prev).add(block._key));
      requestAnimationFrame(() => document.querySelector(`[data-block-key="${block._key}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    }
  }

  function addBlock(type, index) {
    const block = newBlock(type, schema);
    setPicker(null);
    dispatch({ type: "insert", path: ["sections"], index, value: block });
    setOpen((prev) => new Set(prev).add(block._key));
    select(block._key, "canvas");
    reveal.current = { index, edit: true }; // ao redesenhar: mostra o bloco e começa a editar o 1º texto
  }

  // Bloco salvo escolhido no "+": entra só a referência (o conteúdo vem do bloco salvo).
  function addSharedBlock(saved, index) {
    const local = Object.fromEntries((schema.shareable[saved.type] || []).map((name) => [name, schema.blocks[saved.type].fields[name].default ?? ""]));
    const block = withKeys([{ type: saved.type, shared: saved.id, ...local }], schema)[0];
    setPicker(null);
    dispatch({ type: "insert", path: ["sections"], index, value: block });
    select(block._key, "canvas");
    reveal.current = { index, edit: false };
  }

  // Documento importado: troca os blocos num passo só do histórico (ou começa a página com eles).
  function applyImport(next) {
    const value = withKeys(next, schema);
    dispatch(doc ? { type: "set", path: ["sections"], value }
      : { type: "start", doc: { sections: value, theme: resolveTheme(null, schema) } });
    select(null, null);
    setMessage({ text: "Textos importados. Revise e salve.", kind: "success" });
  }

  async function removeBlock(index) {
    const block = sections[index];
    const label = blockDef(schema, block.type).label;
    const ok = await window.Admin.confirm({
      title: `Remover o bloco “${label}”?`,
      text: "O conteúdo deste bloco será perdido quando você salvar (dá para desfazer com Ctrl+Z).",
      action: "Remover bloco", danger: true,
    });
    if (!ok) return;
    dispatch({ type: "remove", path: ["sections"], index });
    const next = sections[index + 1] || sections[index - 1];
    select(next?._key || null, "canvas");
  }

  function start(fromTemplate) {
    const initial = withKeys(fromTemplate ? structuredClone(schema.defaultSections) : ensureRequired([], schema), schema);
    dispatch({ type: "start", doc: { sections: initial, theme: resolveTheme(null, schema) } });
    if (initial[0]) { setOpen(new Set([initial[0]._key])); select(initial[0]._key, "canvas"); }
    setMessage(fromTemplate
      ? { text: "Modelo padrão carregado: clique nos textos da página para substituí-los.", kind: "success" }
      : { text: "", kind: "" });
  }

  /* ---------- Salvar rascunho e publicar ---------- */
  function showError(err) {
    setMessage({
      text: err.status === 401
        ? "Sua sessão expirou. Entre novamente em outra aba e tente de novo (os dados desta tela foram mantidos)."
        : err.message,
      kind: "error",
    });
    const where = /^Bloco (\d+)/.exec(err.message || ""); // "Bloco 3 (FAQ) › ..." -> abre o bloco 3
    if (where) revealBlock(Number(where[1]) - 1, "error");
  }

  // Salva o RASCUNHO (nunca muda o site). Devolve a página salva, ou null se deu erro.
  async function saveDraft() {
    const sent = doc; // o que foi enviado (a pessoa pode continuar editando durante o salvamento)
    try {
      const saved = await api(`/products/${encodeURIComponent(productId)}/sales-page`, {
        method: "PUT", body: stripKeys(sent),
      });
      setPage(saved);
      // A resposta traz os blocos como foram gravados; as chaves antigas mantêm a seleção.
      // "saved" (e não "load"): o histórico continua — dá para desfazer o que veio antes de salvar.
      dispatch({ type: "saved", sent, doc: {
        sections: withKeys(carryKeys(saved.sections, sent.sections), schema),
        theme: resolveTheme(saved.theme, schema),
      } });
      return saved;
    } catch (err) {
      showError(err);
      return null;
    }
  }

  // Modo bloco salvo: grava o bloco (todas as páginas que o usam mudam na hora).
  async function saveShared() {
    const sent = doc;
    try {
      const saved = await api(`/shared-blocks/${encodeURIComponent(sharedId)}`, { method: "PUT", body: sharedBody(sent, schema) });
      setSharedInfo(saved);
      const next = sharedDoc(saved, schema, sent.theme);
      dispatch({ type: "saved", sent, doc: { ...next, sections: withKeys(carryKeys(next.sections, sent.sections), schema) } });
    } catch (err) {
      showError(err);
    }
  }

  async function save() {
    if (saving || !doc) return;
    if (isShared) {
      setSaving("Salvando…");
      setMessage({ text: "", kind: "" });
      await saveShared();
      setSaving(false);
      return;
    }
    // Andamento e resultado aparecem no selo de baixo (PublishBadge); a barra de cima só mostra erros.
    setSaving("Salvando…");
    setMessage({ text: "", kind: "" });
    await saveDraft();
    setSaving(false);
  }
  saveRef.current = save;

  // Publica: salva o rascunho (se houver algo não salvo) e leva essa versão ao ar.
  async function publish() {
    const visibleOnSite = product.status === "published";
    const ok = await window.Admin.confirm({
      title: page?.published_at ? "Publicar as alterações?" : "Publicar a página?",
      text: visibleOnSite
        ? `A versão atual do editor ficará visível para o público em /p/${product.slug}.`
        : `A versão atual ficará pronta para o público, mas só aparece no site quando o produto “${product.title}” estiver como Publicado (hoje: ${PRODUCT_STATUS[product.status]}).`,
      action: page?.published_at ? "Publicar alterações" : "Publicar",
      cancel: "Continuar editando",
    });
    if (!ok) return;
    setSaving("Publicando…");
    setMessage({ text: "", kind: "" });
    if (dirty || !page) {
      if (!(await saveDraft())) { setSaving(false); return; }
    }
    try {
      const published = await api(`/products/${encodeURIComponent(productId)}/sales-page/publish`, { method: "POST" });
      setPage(published); // o selo de baixo passa a "Publicada às …"
    } catch (err) {
      showError(err);
    } finally {
      setSaving(false);
    }
  }

  /* ---------- Telas ---------- */
  if (boot.status === "loading") return <p className="msg" role="status">Carregando…</p>;
  if (boot.status === "error") return <p className="msg error" role="alert">{boot.text}</p>;

  const productUrl = isShared ? "blocos.html" : `produto.html?id=${encodeURIComponent(productId)}`;
  const header = isShared ? (
    <SharedTopBar name={doc?.name ?? ""} type={schema.blocks[sharedInfo.type]?.label} dirty={dirty}
      saving={saving} onSave={save} message={message} />
  ) : (
    <TopBar product={product} productId={productId} productUrl={productUrl} page={page} dirty={dirty} editing={!!doc}
      saving={saving} onSave={save} onPublish={publish} message={message} />
  );
  const unsupported = <UnsupportedNotice productId={productId} productUrl={productUrl} hasPage={!!page}
    backLabel={isShared ? "Voltar aos blocos salvos" : undefined} />;

  const importDialog = !isShared && <ImportText open={importing} onClose={() => setImporting(false)}
    sections={sections} schema={schema} media={media} onApply={applyImport} />;

  if (!doc) {
    return (
      <div className="editor-shell">
        {unsupported}
        <div className="editor-main">
          {header}
          <StartScreen productUrl={productUrl} onStart={start} onImport={() => setImporting(true)} />
          {importDialog}
        </div>
      </div>
    );
  }

  const structure = (
    <>
      <BlockList sections={sections} open={open} selectedKey={selected.key} visible={visible}
        onToggle={toggle} onHover={setHovered}
        onDuplicated={(key, wasOpen) => {
          if (wasOpen) setOpen((prev) => new Set(prev).add(key));
          select(key, "editor");
        }}
        onInsert={(position) => !full && setPicker({ index: position, anchor: null })} />
      <button type="button" className="add-block-btn" disabled={full} onClick={() => setPicker({ index: sections.length, anchor: null })}>
        <span aria-hidden="true">+</span> Adicionar bloco
        {full && <span className="muted small"> (limite de {schema.maxBlocks} blocos)</span>}
      </button>
    </>
  );

  return (
    <EditorContext.Provider value={context}>
      <div className="editor-shell">
        {unsupported}
        <div className="editor-main">
          {header}
          {/* A página ocupa a tela inteira; barras e painel flutuam por cima dela. */}
          <section className="preview-pane" aria-label="Página (clique num texto para editar)">
            <Preview payload={previewPayload}
              previewUrl={isShared ? `/shared-blocks/${encodeURIComponent(sharedId)}/preview` : `/products/${encodeURIComponent(productId)}/sales-page/preview`} renderKey={renderKey} canvas={canvas} device={device}
              selectedIndex={selectedIndex >= 0 ? selectedIndex : null}
              scrollToSelected={selected.from === "editor"}
              onSelectBlock={(index) => revealBlock(index, "preview")}
              hoveredIndex={hovered} onVisibleChange={setVisible}
              badge={isShared
                ? <SharedBadge saved={sharedInfo} dirty={dirty} busy={saving} />
                : <PublishBadge pub={publishState({ page, dirty, product })} busy={saving} />} />
          </section>
          {panel && (
            <SidePanel mode={panel} onMode={setPanel} onClose={() => setPanel(null)}
              modes={isShared ? ["block"] : undefined}
              blockHeader={isShared && <SharedNameField value={doc.name} />}
              block={sections[selectedIndex]} blockIndex={selectedIndex}
              blockHidden={visible !== null && selectedIndex >= 0 && !visible.has(selectedIndex)}
              structure={structure}
              page={<><ThemePicker theme={doc.theme} /><ProductSettingsNote productUrl={productUrl} /></>} />
          )}
          <ToolDock canUndo={history.past.length > 0} canRedo={history.future.length > 0} onUndo={undo} onRedo={redo}
            device={device} onDevice={setDevice} panel={panel} onPanel={setPanel} single={isShared}
            onImport={() => setImporting(true)} />
          {importDialog}
          {!isShared && <BlockPicker position={picker?.index ?? null} anchor={picker?.anchor} total={sections.length}
            onPick={(type) => addBlock(type, picker.index)} onPickShared={(saved) => addSharedBlock(saved, picker.index)}
            onClose={() => setPicker(null)} />}
          <IconMenu open={!!iconPick} anchor={iconPick?.anchor} title="Trocar ícone"
            value={iconPick ? fieldPath(iconPick).reduce((v, k) => v?.[k], doc) : null}
            onPick={(key) => { dispatch({ type: "set", path: fieldPath(iconPick), value: key }); setIconPick(null); }}
            onClose={() => setIconPick(null)} />
        </div>
      </div>
    </EditorContext.Provider>
  );
}
