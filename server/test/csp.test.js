// Testes da Content-Security-Policy (lib/csp.js). Rodar: npm test (node --test)
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { CSP, PIXEL_CSP } = require("../lib/csp");

const parse = (policy) => Object.fromEntries(policy.split("; ").map((d) => {
  const [name, ...values] = d.split(" ");
  return [name, values];
}));

test("política padrão: só o próprio site (igual à de antes do pixel)", () => {
  assert.equal(CSP, "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; "
    + "font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; "
    + "frame-src https://www.youtube-nocookie.com https://player.vimeo.com");
  assert.ok(!CSP.includes("facebook"));
});

test("política do pixel: só acrescenta os endereços da Meta, sem scripts inline", () => {
  const base = parse(CSP), pixel = parse(PIXEL_CSP);
  assert.deepEqual(Object.keys(pixel), Object.keys(base));
  const added = Object.fromEntries(Object.keys(pixel).map((k) => [k, pixel[k].filter((v) => !base[k].includes(v))]).filter(([, v]) => v.length));
  assert.deepEqual(added, {
    "script-src": ["https://connect.facebook.net"],
    "connect-src": ["https://connect.facebook.net", "https://www.facebook.com"],
    "img-src": ["https://www.facebook.com"],
  });
  for (const k of Object.keys(base)) assert.ok(base[k].every((v) => pixel[k].includes(v)), `${k} mantém o que tinha`);
  assert.ok(!PIXEL_CSP.includes("unsafe"));
});
