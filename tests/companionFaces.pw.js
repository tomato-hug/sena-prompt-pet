// Run on the Vite workbench with playwright-cli run-code --filename=tests/companionFaces.pw.js
async (page) => page.evaluate(async () => {
  const { createCharacterPainter } = await import('/src/components/senaExpression.ts');
  const { loadAtlas } = await import('/src/companion/animation.ts');
  const { EMOTIONS } = await import('/src/companion/contracts.ts');
  const faces = await loadAtlas('/sprites/companion_faces.webp');
  const paint = createCharacterPainter();
  const canvas = document.createElement('canvas');
  canvas.width = 180;
  canvas.height = 220;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  const pixels = () => ctx.getImageData(0, 0, 180, 220).data;
  const always = () => true;
  const check = (value, detail) => { if (!value) throw new Error(detail); };
  function difference(a, b, area = always, tolerance = 28) {
    let count = 0;
    for (let i = 0; i < a.length; i += 4) {
      const p = i / 4;
      if (!area(p % 180, Math.floor(p / 180))) continue;
      const aa = a[i + 3], ba = b[i + 3];
      if (Math.abs(aa - ba) > tolerance ||
        [0, 1, 2].some(k => Math.abs(a[i + k] * aa - b[i + k] * ba) > tolerance * 255)) count++;
    }
    return count;
  }
  const report = {};
  for (const [clip, frame] of [
    ['idle_loop', 0], ['peeking_loop', 0], ['peeking_listen_loop', 10],
    ['peeking_rest_loop', 16], ['peeking_start', 0], ['happy_loop', 5], ['browsing_loop', 6],
  ]) {
    const sheet = await loadAtlas('/sprites/' + clip + '.webp');
    const perched = clip.startsWith('peeking');
    function render(overrides) {
      ctx.clearRect(0, 0, 180, 220);
      paint(ctx, { sheet, frame, clip, perched, expression: null, faces, amount: 0, ...overrides });
      return pixels();
    }
    ctx.clearRect(0, 0, 180, 220);
    ctx.drawImage(sheet, frame * 360, 0, 360, 440, 0, 0, 180, 220);
    const native = pixels();
    // Resampling a translucent edge can differ by one 8-bit channel value.
    check(!difference(native, render({}), always, 2), clip + ' changed the native face without a reaction');
    const variants = EMOTIONS.map(expression => render({ expression }));
    let min = Infinity;
    for (let i = 0; i < variants.length; i++) {
      for (let j = 0; j < i; j++) min = Math.min(min, difference(variants[i], variants[j]));
      if (perched) {
        check(!difference(native, variants[i], (_x, y) => y >= 178, 2), clip + ' crossed the rim');
        // The first climbing frame approaches the steady grip from 3.5pt lower.
        const cuffTop = clip === 'peeking_start' ? 179 : 175;
        const paw = (x, y) => y >= cuffTop && y <= 183 && (Math.abs(x - 69) < 3 || Math.abs(x - 119) < 3);
        check(!difference(native, variants[i], paw, 6), clip + ' covered a foreground paw');
      }
    }
    // At the first climbing frame almost the entire face is behind the ledge.
    check(min >= (clip === 'peeking_start' ? 5 : 65), clip + ' contains indistinguishable faces: ' + min);
    report[clip] = min;
    if (clip === 'idle_loop' || clip === 'peeking_loop') {
      const y = perched ? 142 : 91;
      const eyes = (px, py) => Math.abs(px - 94) <= 24 && py >= y + 4 && py < y + 19;
      const mouth = (px, py) => Math.abs(px - 94) <= 6 && py >= y + 18 && py <= y + 25;
      check(difference(variants[1], variants[3], eyes) > 80 && difference(variants[1], variants[3], mouth) > 5,
        clip + ' must change both eyes and mouth on the very same frame');
      for (const gesture of ['ear', 'nod', 'spark']) {
        const base = render({ expression: 'curious' });
        for (const steady of [false, true]) {
          const cue = render({ expression: 'curious', gesture, amount: 1, steady });
          check(difference(base, cue) > 8, 'Invisible ' + gesture + ' on ' + clip);
          if (perched) check(!difference(base, cue, (_x, py) => py >= 172, 2), gesture + ' moved the rim');
        }
      }
    }
    if (clip === 'idle_loop') {
      const imported = EMOTIONS.map(expression => render({ clip: null, expression }));
      const margin = (x, y) => x >= 141 && x <= 167 && y >= 63 && y <= 89;
      for (let i = 0; i < imported.length; i++) {
        check(!difference(native, imported[i], (x, y) => !margin(x, y), 2), 'Changed imported artwork');
        for (let j = 0; j < i; j++) check(difference(imported[i], imported[j], margin) > 8, 'Identical portrait cues');
      }
      for (const gesture of ['ear', 'nod']) {
        const cue = render({ clip: null, expression: 'calm', gesture, amount: 1 });
        check(difference(imported[0], cue) > 16, gesture + ' missing on imported art');
      }
      check(!difference(imported[0], render({ expression: 'calm', faces: undefined }), always, 2),
        'An unavailable face atlas should fall back to the same drawn mood mark');
    }
  }
  return report;
})
