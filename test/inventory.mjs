/** Lista tudo que o app oferece, lida do código. Usada pelo teste e para congelar a referência. */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export async function inventory(appDir) {
  globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.window ??= globalThis;
  const load = (f) => import(pathToFileURL(`${appDir}/js/${f}.js`).href);
  const [S, P, So, M, T] = await Promise.all(['scenes', 'protocol', 'sound', 'musicsync', 'timer'].map(load));
  const html = readFileSync(`${appDir}/index.html`, 'utf8');
  return {
    abas: S.CATEGORIES.map((c) => `${c.id}: ${c.name}`),
    cenas: S.SCENES.map((s) => `${s.cat}/${s.id}: ${s.name} | sons ${s.sound ?? '-'} | extras ${s.extras ?? '-'} | ${s.audio ?? '-'}`),
    gatilhos: S.TRIGGERS.map((t) => `${t.id}: ${t.name}`),
    efeitos: P.EFFECTS.map((e) => `${e.id}: ${e.name}`),
    ordens: P.CHANNEL_ORDERS.map(String),
    sons: Object.entries(So.SOUNDS).map(([k, v]) => `${k}: ${v}`),
    painel: Object.entries(So.PANEL).flatMap(([g, rows]) => rows.map((r) => `${g}: ${r}`)),
    estilos: Object.entries(M.STYLES).map(([k, v]) => `${k}: ${v.name}`),
    controles: [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]),
    opcoes: [...html.matchAll(/<option[^>]*>[^<]*/g)].map((m) => m[0]),
    timer: Object.keys(T).sort(),
  };
}

// node test/inventory.mjs <pasta app> > test/inventario-base.json
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { resolve } = await import('node:path');
  console.log(JSON.stringify(await inventory(resolve(process.argv[2])), null, 1));
}
