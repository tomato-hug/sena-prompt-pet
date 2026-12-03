import { useEffect, useId, useMemo, useReducer, useState } from 'react';
import { ChevronRight, RotateCcw } from 'lucide-react';
import { SCENES, type CompanionConfig, type Locale, type Scene } from '../companion/contracts';
import { previewPerformance, previewScene } from '../companion/preview';
import type { UiDictionary } from '../shared/i18n';
import type { ExpertId } from '../shared/types';
import { SenaCharacter } from './SenaCharacter';

interface CompanionPreviewProps {
  profile: CompanionConfig;
  locale: Locale;
  activeExpert: ExpertId;
  t: UiDictionary['companionPreview'];
}

export default function CompanionPreview({ profile, locale, activeExpert, t }: CompanionPreviewProps) {
  const sceneSelectId = useId();
  const lineSelectId = useId();
  const [scene, setScene] = useState<Scene>('arrive');
  const [lineId, setLineId] = useState('');
  const [reactionId, setReactionId] = useState('');
  const [take, replay] = useReducer((n: number) => n + 1, 0);
  const [restartSerial, setRestartSerial] = useState(0);
  const rows = useMemo(() => previewScene(profile, scene), [profile, scene]);
  // Valid profiles contain a line and a matching reaction in each scene.
  // Resolve IDs on every revision so deleting or reordering a line is safe.
  const lineIndex = Math.max(0, rows.findIndex(row => row.line.id === lineId));
  const { line, reactions } = rows[lineIndex];
  const reactionIndex = Math.max(0, reactions.findIndex(rule => rule.id === reactionId));
  const rule = reactions[reactionIndex];
  const performance = useMemo(() => previewPerformance(profile, rule, take), [profile, rule, take]);
  const posture = performance.wallPose ? performance.wallPose.clip : performance.motion;

  useEffect(() => {
    setLineId(line.id);
    setReactionId(rule.id);
    replay();
  }, [profile, locale, line.id, rule.id]);

  function chooseLine(id: string) {
    setLineId(id);
    setReactionId('');
  }

  return (
    <div className="sena-preview-body">
      <p className="sena-helper-note">{t.hint}</p>
      <div className="sena-preview-controls">
        <div className="sena-preview-field">
          <label htmlFor={sceneSelectId}>{t.scene}</label>
          <select id={sceneSelectId} className="sena-text-input" value={scene} onChange={event => {
            setScene(event.target.value as Scene);
            chooseLine('');
          }}>
            {SCENES.map(value => <option value={value} key={value}>{t.scenes[value]}</option>)}
          </select>
        </div>
        <div className="sena-preview-field">
          <label htmlFor={lineSelectId}>{t.line}</label>
          <select id={lineSelectId} className="sena-text-input" value={line.id} onChange={event => chooseLine(event.target.value)}>
            {rows.map(({ line: option }, index) => (
              <option key={option.id} value={option.id}>{index + 1}/{rows.length} · {t.lengths[option.length]}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="sena-preview-take">
        <div aria-hidden="true" className="sena-preview-figure" data-preview-state={performance.state}>
          <div className="sena-preview-scale">
            <SenaCharacter motionState={performance.motion} expression={rule.emotion} interactive={false} cancelSerial={restartSerial}
              activeExpert={activeExpert} wallPose={performance.wallPose} ambient={performance.ambient} />
          </div>
        </div>
        <div className="sena-preview-caption" lang={locale}>
          <span className="sena-preview-speaker">{profile.persona.name[locale]}</span>
          <div aria-live="polite" aria-atomic="true">
            <p className="sena-preview-line">{line.text[locale]}</p>
            <dl className="sena-preview-performance">
              <div><dt>{t.expression}</dt><dd>{t.emotions[rule.emotion]}</dd></div>
              <div><dt>{t.action}</dt><dd>{t.poses[posture]} · {t.gestures[rule.gesture]}</dd></div>
            </dl>
          </div>
        </div>
      </div>
      <div className="sena-preview-actions">
        <button className="sena-mini-btn" type="button" onClick={() => {
          setRestartSerial(n => n + 1);
          replay();
        }}>
          <RotateCcw size={12} aria-hidden="true" />{t.replay}
        </button>
        {reactions.length > 1 && (
          <button className="sena-mini-btn" type="button"
            onClick={() => setReactionId(reactions[(reactionIndex + 1) % reactions.length].id)}>
            {t.nextAction}
          </button>
        )}
        <button className="sena-mini-btn" type="button" disabled={rows.length < 2}
          onClick={() => chooseLine(rows[(lineIndex + 1) % rows.length].line.id)}>
          {t.next}<ChevronRight size={12} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
