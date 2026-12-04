// Páginas de vendas em HTML pronto (renderizadas no servidor).
const { loadForRender } = require("../sales/pages");
const { renderSalesPage } = require("../sales/render");
const { findSession } = require("../middleware/admin-auth");
const { baseUrl } = require("../lib/base-url"); // prévias de link: og:url e og:image precisam ser absolutos
const { sendErrorPage } = require("../lib/error-page");
const { PIXEL_CSP } = require("../lib/csp");

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const { UUID } = require("../lib/ids");

// Página de erro do site (mesmo visual das demais); sem mensagem, usa o texto padrão do 404.
function notFound(res, message) {
  return sendErrorPage(res, 404, message);
}

async function showPublicPage(req, res) {
  if (!SLUG.test(req.params.slug)) return notFound(res);
  const data = await loadForRender({ slug: req.params.slug, version: "published" });
  if (!data) return notFound(res);
  res.set("Cache-Control", "no-cache"); // o navegador revalida: mudanças publicadas aparecem na hora
  // Empresa com pixel da Meta: a CSP libera os endereços da Meta (o pixel só carrega com o aceite).
  if (data.meta_pixel_id) res.set("Content-Security-Policy", PIXEL_CSP);
  return res.type("html").send(renderSalesPage(data, { baseUrl: baseUrl(req) }));
}

// Pré-visualização para quem está logado no painel: mostra o RASCUNHO salvo (mesmo sem publicar).
async function showPreview(req, res) {
  if (!(await findSession(req))) return res.redirect(302, "/admin/login.html");
  if (!UUID.test(req.params.id)) return notFound(res);
  const data = await loadForRender({ productId: req.params.id, version: "draft" });
  if (!data) return notFound(res, "Este produto ainda não tem página de vendas. Crie a página no painel e salve.");
  return res.type("html").send(renderSalesPage(data, { baseUrl: baseUrl(req), preview: true }));
}

module.exports = { showPublicPage, showPreview };
