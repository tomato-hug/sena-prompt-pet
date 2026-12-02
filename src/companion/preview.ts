import type { CompanionConfig, GestureCue, ReactionRule, Scene, WallPose, WallSubState } from './contracts.ts';

/** A rehearsal follows the order in the current profile and has no activity, clock or speech budget. */
export function previewScene(profile: CompanionConfig, scene: Scene) {
  const rules = profile.rules.filter(rule => rule.scene === scene);
  return profile.dialogue.filter(line => line.scenes.includes(scene)).map(line => ({
    line,
    reactions: rules.filter(rule => line.emotions.includes(rule.emotion)),
  }));
}

type PreviewPerformance =
  | { state: 'offWall'; motion: 'idle' | 'sleepy'; wallPose: null; ambient: GestureCue | null }
  | { state: Exclude<WallSubState, 'offWall'>; motion: 'peeking'; wallPose: WallPose; ambient: null };

export function previewPerformance(profile: CompanionConfig, rule: ReactionRule, serial: number): PreviewPerformance {
  // For a keep rule that can run anywhere, show its desktop performance. A
  // wall-only rule keeps its first declared source posture.
  const source = rule.from.includes('offWall') ? 'offWall' : rule.from[0];
  const state = rule.to === 'keep' ? source : rule.to;
  const cue = { gesture: rule.gesture, durationMs: rule.durationMs, serial };
  if (state === 'offWall') {
    return { state, motion: rule.scene === 'longIdle' ? 'sleepy' : 'idle',
      wallPose: null, ambient: rule.gesture === 'still' ? null : cue };
  }
  return { state, motion: 'peeking', wallPose: { ...profile.states[state], ...cue }, ambient: null };
}
