import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCompanionConfig } from '../src/companion/config.ts';
import { CompanionEngine } from '../src/companion/engine.ts';
import {
  BUILTIN_TEMPERAMENT_IDS,
  PRESENCE_TEMPOS,
  SCENES,
  type CompanionCustomOverlay,
} from '../src/companion/contracts.ts';
import {
  CODER_SHIELD_PACK,
  EYE_POMODORO_PACK,
  GUOCHAO_ELEGANCE_PACK,
  SEASONAL_ALMANAC_PACK,
  SKIN_AUTO_PACK_MAP,
  USER_SELECTABLE_BUILTIN_PACKS,
  parseExternalTonePack,
} from '../src/companion/packs.ts';
import { BUILTIN_TEMPERAMENT_PRESETS } from '../src/companion/presets.ts';
import {
  activeSolarTermsAt,
  estimateSolarTermDate,
  matchesDialogueTimeCondition,
} from '../src/companion/solarTerms.ts';
import {
  createDefaultCustomOverlay,
  synthesizeCompanionBundle,
} from '../src/companion/synthesizer.ts';

test('all 6 built-in temperament presets pass strict CompanionConfig invariants across all 12 scenes and 3 lengths', () => {
  assert.equal(BUILTIN_TEMPERAMENT_PRESETS.length, 6);
  for (const preset of BUILTIN_TEMPERAMENT_PRESETS) {
    assert.ok(BUILTIN_TEMPERAMENT_IDS.includes(preset.id));
    // Verify catchphrase and standalone preset dialogue adhere to authored maxChars
    assert.ok(
      Array.from(preset.persona.voice.catchphrase['zh-CN']).length <=
        preset.persona.voice.maxChars['zh-CN'],
      `${preset.id} zh catchphrase exceeds maxChars`
    );
    assert.ok(
      Array.from(preset.persona.voice.catchphrase.en).length <=
        preset.persona.voice.maxChars.en,
      `${preset.id} en catchphrase exceeds maxChars`
    );
    for (const l of preset.dialogue) {
      assert.ok(
        Array.from(l.text['zh-CN']).length <= preset.persona.voice.maxChars['zh-CN'],
        `${preset.id} line ${l.id} zh exceeds maxChars`
      );
      assert.ok(
        Array.from(l.text.en).length <= preset.persona.voice.maxChars.en,
        `${preset.id} line ${l.id} en exceeds maxChars`
      );
    }
    for (const scene of SCENES) {
      const sceneLines = preset.dialogue.filter((l) => l.scenes.includes(scene));
      assert.ok(sceneLines.length >= 3, `${preset.id} scene ${scene} has >=3 lines`);
      for (const len of ['short', 'medium', 'long'] as const) {
        assert.ok(
          sceneLines.some((l) => l.length === len),
          `${preset.id} scene ${scene} covers ${len}`
        );
      }
    }

    // Synthesize across all 3 presence tempos and skins
    for (const tempo of PRESENCE_TEMPOS) {
      for (const skin of ['classic', 'qingci', 'jinli', 'shanhai', 'patissier']) {
        const overlay: CompanionCustomOverlay = {
          ...createDefaultCustomOverlay(),
          activePresetId: preset.id,
          tempoMode: tempo,
          activePackIds: USER_SELECTABLE_BUILTIN_PACKS.map((p) => p.id),
        };
        const bundle = synthesizeCompanionBundle({
          rawOverlayJson: JSON.stringify(overlay),
          activeSkin: skin,
          now: new Date(2026, 11, 21, 9, 30, 0), // Monday on Winter Solstice
        });
        assert.equal(bundle.quarantined.length, 0);
        assert.doesNotThrow(() => parseCompanionConfig(JSON.stringify(bundle.config)));
      }
    }
  }
});

test('4 built-in micro-packs contain exact expected bilingual counts and skin linkage works non-destructively', () => {
  assert.equal(GUOCHAO_ELEGANCE_PACK.dialogue.length, 12);
  assert.equal(CODER_SHIELD_PACK.dialogue.length, 20);
  assert.equal(EYE_POMODORO_PACK.dialogue.length, 20);
  assert.equal(SEASONAL_ALMANAC_PACK.dialogue.length, 24);
  assert.equal(Object.keys(SKIN_AUTO_PACK_MAP).length, 4);

  // Skin auto-link injects qingci and patissier lines when skinToneLinkEnabled=true
  const patissierLinked = synthesizeCompanionBundle({
    rawOverlayJson: JSON.stringify(createDefaultCustomOverlay()),
    activeSkin: 'patissier',
  });
  assert.ok(patissierLinked.config.dialogue.some((l) => l.id === 'pack.patissier.01'));
  const linked = synthesizeCompanionBundle({
    rawOverlayJson: JSON.stringify(createDefaultCustomOverlay()),
    activeSkin: 'qingci',
  });
  assert.ok(linked.config.dialogue.some((l) => l.id === 'pack.qingci.01'));

  // Turning off skinToneLinkEnabled omits skin auto-pack
  const unlinkedOverlay = { ...createDefaultCustomOverlay(), skinToneLinkEnabled: false };
  const unlinked = synthesizeCompanionBundle({
    rawOverlayJson: JSON.stringify(unlinkedOverlay),
    activeSkin: 'qingci',
  });
  assert.ok(!unlinked.config.dialogue.some((l) => l.id === 'pack.qingci.01'));
});

test('solar term & weekday local calendar filter activates only inside target windows', () => {
  const dongzhi2026 = estimateSolarTermDate(2026, 'dongzhi');
  assert.equal(dongzhi2026.getMonth(), 11); // December
  assert.ok(activeSolarTermsAt(dongzhi2026).includes('dongzhi'));
  assert.ok(!activeSolarTermsAt(new Date(2026, 5, 10, 12, 0)).includes('dongzhi'));

  // Monday 09:00 activates Monday morning line pack.season.17, excludes Friday sign-off pack.season.21
  const mondayMorning = new Date(2026, 11, 7, 9, 0, 0); // 2026-12-07 is Monday
  assert.equal(mondayMorning.getDay(), 1);
  const monBundle = synthesizeCompanionBundle({
    rawOverlayJson: JSON.stringify({
      ...createDefaultCustomOverlay(),
      activePackIds: ['pack.seasonal_almanac'],
    }),
    now: mondayMorning,
  });
  assert.ok(monBundle.config.dialogue.some((l) => l.id === 'pack.season.17'));
  assert.ok(!monBundle.config.dialogue.some((l) => l.id === 'pack.season.21'));

  // Friday 18:00 activates Friday sign-off pack.season.21, excludes Monday morning pack.season.17
  const fridayEvening = new Date(2026, 11, 11, 18, 0, 0); // 2026-12-11 is Friday
  assert.equal(fridayEvening.getDay(), 5);
  assert.ok(
    matchesDialogueTimeCondition({ weekdays: [5], hourRange: [16, 23] }, fridayEvening)
  );
  const friBundle = synthesizeCompanionBundle({
    rawOverlayJson: JSON.stringify({
      ...createDefaultCustomOverlay(),
      activePackIds: ['pack.seasonal_almanac'],
    }),
    now: fridayEvening,
  });
  assert.ok(friBundle.config.dialogue.some((l) => l.id === 'pack.season.21'));
  assert.ok(!friBundle.config.dialogue.some((l) => l.id === 'pack.season.17'));
});

test('single-locale custom pinned lines, muted-all empty-pool guard, 1h speech mute, and bad external pack quarantine', () => {
  const allFoxIds = BUILTIN_TEMPERAMENT_PRESETS[0].dialogue.map((d) => d.id);
  const now = new Date(2026, 11, 3, 14, 0, 0);
  const overlay: CompanionCustomOverlay = {
    ...createDefaultCustomOverlay(),
    activePresetId: 'minimal_hacker',
    muteUntilMs: now.getTime() + 3_600_000, // Muted for 1h
    pinnedLines: [
      {
        id: 'user.pin.single_zh',
        text: '先把核心接口契约写死，再动手写实现！', // Single-language Chinese string > 18 chars!
        timingGroup: 'typing_flow',
        emotion: 'playful',
        frequency: 'signature',
      },
    ],
    // Try muting EVERY single line in minimal_hacker + fox_gentle to stress-test Empty-Pool Guard!
    mutedLineIds: [
      ...allFoxIds,
      ...BUILTIN_TEMPERAMENT_PRESETS.find((p) => p.id === 'minimal_hacker')!.dialogue.map(
        (d) => d.id
      ),
    ],
  };

  const badPackRaw = JSON.stringify({
    format: 'senapack-v1',
    id: 'pack.community_demo',
    name: '社区单语测试包',
    dialogue: [
      {
        id: 'comm.good.1',
        scenes: ['arrive'],
        emotions: ['calm'],
        text: '单语社区词包也能直接生效！',
      },
      {
        id: 'comm.bad.url',
        scenes: ['arrive'],
        emotions: ['calm'],
        text: 'bad link https://evil.example.com',
      },
    ],
  });

  const parsedExt = parseExternalTonePack(badPackRaw, 'community.senapack.json');
  assert.ok(parsedExt.pack);

  const bundle = synthesizeCompanionBundle({
    snapshot: {
      stamp: 'test-stamp',
      customOverlay: JSON.stringify({
        ...overlay,
        activePackIds: ['pack.community_demo'],
      }),
      legacyOverride: null,
      externalPacks: [{ filename: 'community.senapack.json', content: badPackRaw }],
      configDir: '/tmp',
    },
    now,
  });

  // Bad URL line was quarantined without rejecting the good community line or user pinned line
  assert.equal(bundle.quarantined.length, 1);
  assert.equal(bundle.quarantined[0].entryId, 'comm.bad.url');
  const pinLine = bundle.config.dialogue.find((l) => l.id === 'user.pin.single_zh');
  assert.ok(pinLine);
  assert.equal(pinLine.text['zh-CN'], pinLine.text.en); // Auto-mirrored single-locale!
  assert.ok(bundle.config.dialogue.some((l) => l.id === 'comm.good.1'));

  // 1h mute sets maxSpeechPerMinute = 0 while CompanionEngine continues running physical gestures safely
  assert.equal(bundle.config.thresholds.maxSpeechPerMinute, 0);
  const engine = new CompanionEngine(bundle.config, () => 0.2);
  const stepDecision = engine.step(
    {
      seq: 1,
      count: 0,
      elapsedMs: 220,
      idleMs: 0,
      perched: true,
      targetChanged: true,
      enabled: true,
    },
    1000,
    14,
    'zh-CN'
  );
  assert.equal(stepDecision.speech, null);
  assert.ok(stepDecision.pose !== null);
});
