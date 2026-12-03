// Synthetic counts only. Run with Node 22.18+ via npm run companion:demo.
import { CompanionEngine } from '../src/companion/engine.ts';
import { defaultConfig } from '../src/companion/config.ts';

const engine = new CompanionEngine(defaultConfig, () => 0.15);
let seq = 0;
let previous;
for (let now = 0; now <= 35000; now += 225) {
  const perched = now < 33750;
  const count = now === 1125 ? 1 : now >= 2025 && now <= 21600 ? 2 : 0;
  const idleMs = now <= 21600 ? 0 : now - 21600;
  const sample = { seq: ++seq, count, elapsedMs: 225, idleMs, perched, enabled: true, targetChanged: false };
  const result = engine.step(sample, now, 14, 'zh-CN');
  if (previous !== result.state || result.speech) {
    console.log(now, result.state, result.emotion, result.pose?.clip ?? 'desktop', result.speech?.text ?? '');
  }
  previous = result.state;
}
