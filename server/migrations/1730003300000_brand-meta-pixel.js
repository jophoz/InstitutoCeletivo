/* Pixel da Meta de cada empresa (aba Empresas do painel). As páginas de produto dela (/p/... e
   /produto) carregam o pixel depois que o visitante aceita os cookies (public/js/pixel.js).
   - meta_pixel_id: o ID do pixel (só números). Texto, não número: o ID pode passar do maior inteiro
     que o JavaScript guarda sem perder dígitos. Vazio = a empresa não usa pixel. */

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE brands
      ADD COLUMN meta_pixel_id VARCHAR(20),
      ADD CONSTRAINT brands_meta_pixel_id CHECK (meta_pixel_id IS NULL OR meta_pixel_id ~ '^[0-9]{10,20}$');
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    ALTER TABLE brands
      DROP CONSTRAINT brands_meta_pixel_id,
      DROP COLUMN meta_pixel_id;
  `);
};
