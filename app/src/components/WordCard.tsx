import { useState } from 'react';
import { api } from '../api.ts';
import { playBase64Wav } from '../learning/mastery.ts';
import { chipCategoryClass } from '../learning/tokenizer.ts';
import type { LexiconEntry } from '../types.ts';

interface WordCardProps {
  entry: LexiconEntry;
  exampleSentence: string;
  isSaved: boolean;
  isKnown: boolean;
  defaultExpanded?: boolean;
  replaySpeed?: number;
  onReplaySpeedChange?: (speed: number) => void;
  onSave: () => Promise<void>;
  onToggleKnown: () => Promise<void>;
  onClose: () => void;
}

/**
 * Three-layer Progressive Disclosure card:
 * - Compact Quick Pill (Layer 2): word · reading (romaji) — 1-line meaning + [ + Save ] [ Got it ] [ Why? ▾ ] [ ↺ 5s ]
 * - Expanded Deep Dive (Layer 3): category/JLPT badges, VTuber/slang origin or grammar note, full context sentence
 */
export function WordCard({
  entry,
  exampleSentence,
  isSaved,
  isKnown,
  defaultExpanded = false,
  replaySpeed = 1.0,
  onReplaySpeedChange,
  onSave,
  onToggleKnown,
  onClose,
}: WordCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [replayNote, setReplayNote] = useState<string | null>(null);
  const [replaying, setReplaying] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave();
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 1200);
    } finally {
      setSaving(false);
    }
  };

  const handleReplay = async () => {
    setReplaying(true);
    setReplayNote(null);
    try {
      const clip = await api.audioReplayLastSeconds(5, replaySpeed);
      if (clip.available && clip.wavBase64) {
        await playBase64Wav(clip.wavBase64, clip.playbackRate);
        setReplayNote(`Played ${clip.durationSec.toFixed(1)}s @ ${clip.playbackRate.toFixed(2)}×`);
      } else {
        setReplayNote(clip.message);
      }
    } catch {
      setReplayNote('Could not play replay clip.');
    } finally {
      setReplaying(false);
    }
  };

  const readingPart = [entry.reading, entry.romaji ? `(${entry.romaji})` : '']
    .filter(Boolean)
    .join(' ');

  const isSlow = replaySpeed <= 0.85;
  const noteLabel =
    entry.category === 'grammar'
      ? 'Grammar & Particle Note'
      : entry.category === 'slang' || entry.category === 'vtuber'
        ? 'VTuber / Net-Slang Origin'
        : 'Nuance & Usage';

  return (
    <div
      className={`quick-pill ${expanded ? 'expanded' : ''} ${justSaved ? 'card-pop' : ''}`}
      role="dialog"
      aria-label={entry.surface}
    >
      {/* Layer 2: Compact 1-Line Quick Pill */}
      <div className="qp-top">
        <div className="qp-summary">
          <strong className="qp-word">{entry.surface}</strong>
          {readingPart && <span className="qp-reading">· {readingPart}</span>}
          <span className="qp-sep">—</span>
          <span className="qp-meaning">{entry.meaning}</span>
        </div>
        <button className="icon-close" onClick={onClose} title="Close">
          ×
        </button>
      </div>

      <div className="qp-actions">
        <button
          type="button"
          className={`qp-btn qp-save ${isSaved || justSaved ? 'saved' : ''}`}
          onClick={handleSave}
          disabled={saving}
        >
          {justSaved ? '✓ Saved' : isSaved ? '★ Saved' : '+ Save'}
        </button>
        <button
          type="button"
          className={`qp-btn qp-known ${isKnown ? 'active' : ''}`}
          onClick={() => void onToggleKnown()}
          title={isKnown ? 'Bring back subtle underline' : 'Stop underlining this word'}
        >
          {isKnown ? '✓ Known' : 'Got it'}
        </button>
        <button
          type="button"
          className={`qp-btn qp-why ${expanded ? 'open' : ''}`}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? 'Hide ▴' : 'Why? ▾'}
        </button>
        <div className="qp-replay-group">
          <button
            type="button"
            className="qp-btn qp-replay"
            onClick={() => void handleReplay()}
            disabled={replaying}
            title="Replay last 5 seconds of captured audio"
          >
            ↺ 5s
          </button>
          <button
            type="button"
            className={`qp-btn qp-speed ${isSlow ? 'active' : ''}`}
            onClick={() => onReplaySpeedChange?.(isSlow ? 1.0 : 0.75)}
            title="Toggle 0.75× slow pronunciation replay"
          >
            0.75×
          </button>
        </div>
      </div>

      {replayNote && <div className="qp-replay-note">{replayNote}</div>}

      {/* Layer 3: Expanded Deep-Dive Card */}
      {expanded && (
        <div className="qp-deep-dive">
          <div className="word-card-badges">
            <span className={`badge ${chipCategoryClass(entry.category)}`}>{entry.category}</span>
            {entry.jlpt && <span className="badge badge-jlpt">{entry.jlpt}</span>}
          </div>

          {entry.note && (
            <div className="dd-block">
              <div className="dd-label">{noteLabel}</div>
              <p className="dd-text">{entry.note}</p>
            </div>
          )}

          {!entry.note && (
            <div className="dd-block">
              <div className="dd-label">Natural Vibe</div>
              <p className="dd-text">
                Used directly in stream speech as “{entry.meaning}”. Save it to practice in your Stream Recap quiz.
              </p>
            </div>
          )}

          {exampleSentence && (
            <div className="dd-block">
              <div className="dd-label">Stream Context</div>
              <p className="dd-context">“{exampleSentence}”</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
