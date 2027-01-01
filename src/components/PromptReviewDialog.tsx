import { useEffect, useRef, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { isTauriRuntime } from '../shared/bridge';
import type { AppLocale } from '../shared/types';

export interface PromptReview {
  original: string;
  result: string;
  changes: string[];
  missing: string[];
}

// Review is deliberately separate from the panel's working draft. Opening a
// shortcut result must not replace a different task or trigger another request.
export function PromptReviewDialog({ review, locale, onDismiss }: {
  review: PromptReview;
  locale: AppLocale;
  onDismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState(review.result);
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const en = locale === 'en';
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    setText(review.result);
    setStatus('idle');
  }, [review]);

  const copy = async () => {
    try {
      if (isTauriRuntime()) {
        const { invoke } = await import('@tauri-apps/api/core');
        await invoke('copy_prompt_to_clipboard', { text });
      } else {
        await navigator.clipboard.writeText(text);
      }
      setStatus('copied');
    } catch {
      setStatus('error');
    }
  };
  return (
    <dialog className="sena-prompt-review" ref={dialog} aria-labelledby="review-title"
      onCancel={onDismiss} onKeyDown={(e) => e.stopPropagation()}>
      <div className="sena-output-header">
        <strong id="review-title">{en ? 'Review changes' : '核对改动'}</strong>
        <button type="button" className="sena-icon-btn" aria-label={en ? 'Close' : '关闭'} onClick={onDismiss}><X size={15} /></button>
      </div>
      <div className="sena-review-summary">
        {review.changes.length > 0 && <div>{en ? 'Possible changes · ' : '疑似新增或改变的条件 · '}{review.changes.join(' / ')}</div>}
        {review.missing.length > 0 && <div>{en ? 'Missing · ' : '可能遗漏 · '}{review.missing.join(' / ')}</div>}
      </div>
      <details open>
        <summary>{en ? 'Original' : '原稿'}</summary>
        <p>{review.original}</p>
      </details>
      <label htmlFor="sena-reviewed-text">{en ? 'Edit before copying' : '改稿 · 可编辑后复制'}</label>
      <textarea id="sena-reviewed-text" value={text} spellCheck={false}
        onChange={(e) => { setText(e.target.value); setStatus('idle'); }} />
      <div className="sena-output-header">
        <span role="status">{status === 'error'
          ? (en ? 'Copy failed. Select text to copy.' : '复制失败，可选中文字手动复制')
          : (en ? 'Original draft unchanged' : '未替换原稿')}</span>
        <button type="button" className="sena-copy-btn" disabled={!text.trim()} onClick={() => void copy()}>
          {status === 'copied' ? <Check size={13}/> : <Copy size={13}/>}
          {status === 'copied' ? (en ? 'Copied' : '已复制') : (en ? 'Copy revision' : '复制改稿')}
        </button>
      </div>
    </dialog>
  );
}
