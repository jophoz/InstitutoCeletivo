/* Pixel da Meta nas páginas de produto (/p/... e /produto), com o aviso de cookies.
   - O ID vem da empresa do produto (aba Empresas): na página de vendas, em data-pixel no <body>
     (server/sales/render.js); em /produto, main.js chama SitePixel.start depois de carregar o produto.
   - Nada da Meta é carregado antes de o visitante clicar em "Aceitar": nem o script, nem cookies.
     Quem recusa (ou ignora o aviso) não é medido pela Meta. A contagem própria do site (track.js,
     sem cookies) continua igual para todos.
   - Eventos enviados por aqui: PageView e ViewContent ao abrir a página, e AddToCart no clique em
     "comprar". InitiateCheckout (checkout aberto) e Purchase (compra) vêm do pixel do checkout da
     Kiwify: enviá-los daqui contaria tudo duas vezes.
   - No clique em "comprar", o fbclid (código do clique no anúncio) segue no link até a Kiwify, para
     o pixel de lá ligar a compra ao anúncio (server/lib/offer.js repassa).
   - "Preferências de cookies" (rodapé) reabre o aviso; recusar depois de aceitar desliga o pixel e
     apaga os cookies dele, e o fbclid sai dos botões de compra; aceitar de novo religa o pixel.
     A escolha vale 6 meses (depois o aviso volta).
   Página copiada em outro site (data-ref, ver venda.js): o pixel não inicia. */
(function () {
  "use strict";
  if (document.documentElement.hasAttribute("data-editor")) return; // prévia do editor do painel

  var KEY = "consentimento-cookies";
  var VERSION = 1; // subir quando o texto do aviso mudar de forma relevante: o aviso volta para todos
  var MAX_AGE = 180 * 864e5;
  var ID = /^[0-9]{10,20}$/;
  var CLICK_ID = /^[A-Za-z0-9_-]{10,500}$/; // mesmo formato aceito pelo servidor (lib/offer.js)
  var memory = null; // escolha desta página quando o navegador bloqueia o armazenamento
  var config = null, loaded = false, banner = null, opener = null;

  /* ---------- Escolha do visitante ---------- */
  function choice() {
    var c = memory;
    try { c = JSON.parse(localStorage.getItem(KEY) || "null") || memory; } catch (e) { /* bloqueado */ }
    if (!c || c.v !== VERSION || (c.escolha !== "aceito" && c.escolha !== "recusado")) return null;
    return Date.now() - c.em < MAX_AGE ? c.escolha : null;
  }
  function save(value) {
    memory = { v: VERSION, escolha: value, em: Date.now() };
    try { localStorage.setItem(KEY, JSON.stringify(memory)); } catch (e) { /* vale só para esta página */ }
  }

  // Página de vendas copiada em outro domínio: o endereço original vem embaralhado em data-ref.
  function ownSite() {
    var main = document.getElementById("conteudo");
    var ref = main && main.getAttribute("data-ref");
    if (!ref) return true; // /produto (não tem data-ref)
    var bare = function (h) { return String(h).toLowerCase().replace(/^www\./, ""); };
    try { return bare(new URL(atob(ref.split("").reverse().join(""))).hostname) === bare(location.hostname); }
    catch (e) { return false; }
  }

  /* ---------- Pixel ---------- */
  function data(price) {
    var d = { content_ids: [config.product], content_type: "product", content_name: config.name };
    var value = Number(price);
    if (price !== null && price !== undefined && price !== "" && isFinite(value)) { d.value = value; d.currency = "BRL"; }
    return d;
  }

  // Código padrão da Meta (a fila fbq), aqui e não inline no HTML: a CSP do site não aceita scripts inline.
  function load() {
    // Já carregado: a pessoa recusou e voltou a aceitar nesta página. Só religa, sem repetir
    // o PageView e o ViewContent.
    if (loaded) { window.fbq("consent", "grant"); return; }
    if (!config || !ownSite()) return;
    loaded = true;
    var f = window.fbq = function () { f.callMethod ? f.callMethod.apply(f, arguments) : f.queue.push(arguments); };
    if (!window._fbq) window._fbq = f;
    f.push = f; f.loaded = true; f.version = "2.0"; f.queue = [];
    f.disablePushState = true; // a página não troca de endereço sozinha: uma visita por carregamento
    var s = document.createElement("script");
    s.async = true;
    s.src = "https://connect.facebook.net/en_US/fbevents.js";
    document.head.appendChild(s);
    // Sem coleta automática (textos de botões e dados da página): só os eventos abaixo.
    f("set", "autoConfig", false, config.id);
    f("init", config.id);
    f("trackSingle", config.id, "PageView");
    f("trackSingle", config.id, "ViewContent", data(config.price));
  }

  // Endereço do botão, se ele for um botão de compra deste site (/comprar/<produto>).
  function buyUrl(a) {
    var url;
    try { url = new URL(a.href); } catch (e) { return null; }
    return url.origin === location.origin && /^\/comprar\/[^/]+$/.test(url.pathname) ? url : null;
  }

  // Tira o fbclid que um clique anterior deixou no botão.
  function dropClickId(a) {
    var url = buyUrl(a);
    if (!url || !url.searchParams.has("fbclid")) return;
    url.searchParams.delete("fbclid");
    a.href = url.toString();
  }

  // Desliga o pixel, limpa os botões de compra e apaga os cookies dele (_fbp e _fbc), no domínio
  // atual e nos de cima.
  function stop() {
    if (loaded && window.fbq) window.fbq("consent", "revoke");
    [].forEach.call(document.querySelectorAll("a.btn-cta"), dropClickId);
    var parts = location.hostname.split("."), domains = [""];
    for (var i = 0; i < parts.length - 1; i++) domains.push("." + parts.slice(i).join("."));
    ["_fbp", "_fbc"].forEach(function (name) {
      domains.forEach(function (d) { document.cookie = name + "=; Max-Age=0; path=/" + (d ? "; domain=" + d : ""); });
    });
  }

  // fbclid do anúncio: o do endereço atual ou, se a pessoa já navegou, o guardado pelo pixel no
  // cookie _fbc ("fb.1.<data>.<fbclid>"). Só existe para quem aceitou os cookies.
  function clickId() {
    var v = new URLSearchParams(location.search).get("fbclid");
    if (!v) {
      var m = /(?:^|;\s*)_fbc=fb\.\d+\.\d+\.([^;]+)/.exec(document.cookie);
      try { v = m ? decodeURIComponent(m[1]) : null; } catch (e) { v = null; }
    }
    return v && CLICK_ID.test(v) ? v : null;
  }

  // Clique em "comprar" (/comprar/<produto>, com ?opcao=melhor na Melhor opção). Botões que só rolam
  // a página até a oferta (#oferta) não contam, como em track.js.
  document.addEventListener("click", function (event) {
    var a = event.target.closest && event.target.closest("a.btn-cta");
    if (!a) return;
    // Sem aceite (inclusive se a recusa foi feita em outra aba), o botão segue sem o fbclid.
    if (choice() !== "aceito") { dropClickId(a); return; }
    var url = loaded && buyUrl(a);
    if (!url) return;
    var best = url.searchParams.get("opcao") === "melhor";
    window.fbq("trackSingle", config.id, "AddToCart", data(best ? config.priceBest : config.price));
    var fbclid = clickId();
    if (fbclid && !url.searchParams.has("fbclid")) {
      url.searchParams.set("fbclid", fbclid);
      a.href = url.toString();
    }
  }, true);

  /* ---------- Aviso de cookies ---------- */
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    (children || []).forEach(function (c) { node.append(c); });
    return node;
  }

  function decide(value) {
    var before = choice();
    save(value);
    close();
    if (value === "aceito") load();
    else if (before === "aceito" || loaded) stop();
  }

  function close() {
    if (!banner) return;
    banner.remove();
    banner = null;
    document.body.style.paddingBottom = "";
    if (opener) { opener.focus(); opener = null; }
  }

  // Aviso no pé da tela, sem bloquear a página. Recusar e Aceitar têm o mesmo destaque.
  function show(fromButton) {
    if (banner) return;
    var current = choice();
    var text = el("p", { "class": "cookie-text" }, [
      "Usamos cookies da Meta (Facebook e Instagram) para medir nossos anúncios e mostrar anúncios dos nossos produtos para você. Eles só são ativados se você aceitar. ",
      el("a", { href: "/privacidade" }, ["Saiba mais na Política de privacidade"]), "."
    ]);
    if (current) text.append(" ", el("strong", {}, [current === "aceito" ? "Hoje: aceitos." : "Hoje: recusados."]));
    var refuse = el("button", { type: "button", "class": "cookie-btn" }, ["Recusar"]);
    var accept = el("button", { type: "button", "class": "cookie-btn" }, ["Aceitar"]);
    refuse.addEventListener("click", function () { decide("recusado"); });
    accept.addEventListener("click", function () { decide("aceito"); });
    banner = el("section", { id: "aviso-cookies", "class": "cookie-banner", "aria-label": "Aviso de cookies" }, [
      el("div", { "class": "cookie-inner" }, [text, el("div", { "class": "cookie-actions" }, [refuse, accept])])
    ]);
    document.body.append(banner);
    // Espaço no fim da página: o aviso não cobre o rodapé.
    document.body.style.paddingBottom = banner.offsetHeight + "px";
    if (fromButton) { opener = fromButton; refuse.focus(); }
  }

  // Botões "Preferências de cookies" (rodapé): ocultos até este arquivo rodar.
  [].forEach.call(document.querySelectorAll("[data-cookie-prefs]"), function (b) {
    b.hidden = false;
    b.addEventListener("click", function () { close(); show(b); });
  });

  function start(c) {
    if (config || !c || !ID.test(String(c.id || "")) || !ownSite()) return;
    config = { id: String(c.id), product: c.product || "", name: c.name || "", price: c.price, priceBest: c.priceBest };
    var current = choice();
    if (current === "aceito") load();
    else if (!current) show(null);
  }

  window.SitePixel = { start: start };

  // Página de vendas: os dados já vêm no <body>. /produto: main.js chama start.
  var body = document.body;
  if (body && body.getAttribute("data-pixel")) {
    start({
      id: body.getAttribute("data-pixel"), product: body.getAttribute("data-pixel-product"),
      name: body.getAttribute("data-pixel-name"), price: body.getAttribute("data-pixel-price"),
      priceBest: body.getAttribute("data-pixel-price-best")
    });
  }
})();
