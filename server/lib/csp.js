// Content-Security-Policy do site (cabeçalho enviado em todas as respostas, ver app.js).
// A política padrão só permite recursos do próprio site: mesmo que algum texto malicioso escapasse
// do template, o navegador não carregaria scripts de fora.
// A política "pixel" vale só nas páginas de produto que podem carregar o pixel da Meta (/p/... de
// empresa com pixel e /produto): acrescenta os endereços da Meta e nada mais. O pixel só é carregado
// depois que o visitante aceita os cookies (public/js/pixel.js); a CSP apenas deixa de bloqueá-lo.
const META_SCRIPT = "https://connect.facebook.net"; // fbevents.js e /signals/config/<id>
const META_EVENTS = "https://www.facebook.com"; // envio dos eventos (www.facebook.com/tr)

function buildCsp({ pixel = false } = {}) {
  const meta = (list) => (pixel ? `${list} ${META_SCRIPT}` : list);
  return [
    "default-src 'self'",
    `script-src ${meta("'self'")}`,
    "style-src 'self'",
    `connect-src 'self'${pixel ? ` ${META_SCRIPT} ${META_EVENTS}` : ""}`,
    `img-src 'self' data:${pixel ? ` ${META_EVENTS}` : ""}`,
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    // Único iframe permitido: o vídeo de apresentação da abertura (YouTube sem cookies e Vimeo).
    "frame-src https://www.youtube-nocookie.com https://player.vimeo.com",
  ].join("; ");
}

const CSP = buildCsp();
const PIXEL_CSP = buildCsp({ pixel: true });

module.exports = { CSP, PIXEL_CSP, buildCsp };
