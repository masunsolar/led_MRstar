/**
 * clock.js: relógio que não engasga com a janela minimizada.
 * Usado pelas cenas (luz), pelo detector de batidas e pelo medidor de som.
 */

/**
 * Relógio num Web Worker. Por quê: com a janela minimizada, o navegador
 * reduz o setInterval da página para 1 vez por segundo (economia de
 * bateria), e a cena ficaria travando. Timers dentro de um Worker não
 * sofrem esse corte. O Worker só "bate o tempo"; a conta continua aqui.
 */
export function makeClock(ms, fn) {
  try {
    const src = `setInterval(() => postMessage(0), ${ms});`;
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    const w = new Worker(url);
    URL.revokeObjectURL(url);
    w.onmessage = fn;
    return { stop: () => w.terminate() };
  } catch {
    const h = setInterval(fn, ms); // sem Worker: cai para o timer normal
    return { stop: () => clearInterval(h) };
  }
}
