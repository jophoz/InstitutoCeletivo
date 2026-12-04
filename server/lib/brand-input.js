// Validação do corpo das requisições de empresas (separada do controller, sem banco, para os testes).
const { UUID } = require("./ids");
const MAX_NAME = 80;
// ID do pixel da Meta: só números (o Gerenciador de Eventos mostra 15 ou 16 dígitos).
const PIXEL_ID = /^[0-9]{10,20}$/;

// Corpo de criação ou alteração: { name, logo_id, icon_id, is_default, meta_pixel_id }. icon_id é
// opcional (ícone da aba); is_default marca a empresa padrão do site (padrão: false); meta_pixel_id é
// o pixel da Meta das páginas de produto dela (vazio = sem pixel). Devolve { value } ou { error }.
function normalizeBrandBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Envie um objeto JSON." };
  const unknown = Object.keys(body).filter((k) => !["name", "logo_id", "icon_id", "is_default", "meta_pixel_id"].includes(k));
  if (unknown.length) return { error: `Campo(s) não suportado(s): ${unknown.join(", ")}.` };

  if (body.name !== undefined && body.name !== null && typeof body.name !== "string") {
    return { error: "O nome deve ser texto." };
  }
  const name = body.name?.trim() || null;
  if (name && name.length > MAX_NAME) return { error: `O nome deve ter no máximo ${MAX_NAME} caracteres.` };

  const logoId = body.logo_id ?? null;
  if (logoId !== null && !UUID.test(logoId)) return { error: "logo_id inválido." };
  if (!name && !logoId) return { error: "Informe o nome da empresa, o logo ou os dois." };
  const iconId = body.icon_id ?? null;
  if (iconId !== null && !UUID.test(iconId)) return { error: "icon_id inválido." };
  const isDefault = body.is_default ?? false;
  if (typeof isDefault !== "boolean") return { error: "is_default deve ser true ou false." };

  const pixel = body.meta_pixel_id ?? null;
  if (pixel !== null && typeof pixel !== "string") return { error: "O ID do pixel deve ser texto." };
  const metaPixelId = pixel?.trim() || null;
  if (metaPixelId && !PIXEL_ID.test(metaPixelId)) {
    return { error: "O ID do pixel da Meta deve ter só números (de 10 a 20). Copie-o do Gerenciador de Eventos." };
  }
  return { value: { name, logoId, iconId, isDefault, metaPixelId } };
}

module.exports = { UUID, PIXEL_ID, normalizeBrandBody };
