import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, DEFAULT_SETTINGS, DEMO_SUBTITLE, isTauriRuntime, subscribeEvent } from '../api.ts';
import { getGlanceCue, shouldShowFurigana } from '../learning/mastery.ts';
import { buildLexiconIndex, tokenizeWithLexicon } from '../learning/tokenizer.ts';
import type { AppSettings, LexiconEntry, SubtitleEvent } from '../types.ts';
import { WordCard } from './WordCard.tsx';

export function OverlayWindow() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [subtitle, setSubtitle] = useState<SubtitleEvent>(DEMO_SUBTITLE);
  const [lexicon, setLexicon] = useState<LexiconEntry[]>([]);
  const [savedSet, setSavedSet] = useState<Set<string>>(new Set());
  const [knownSet, setKnownSet] = useState<Set<string>>(new Set());

  // Progressive disclosure state: pinned card (clicked) vs quick hover preview
  const [activeCard, setActiveCard] = useState<LexiconEntry | null>(null);
  const [pinned, setPinned] = useState(false);
  const [loadingWord, setLoadingWord] = useState<string | null>(null);
  const hoverCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void Promise.all([
      api.getSettings(),
      api.getLatestSubtitle(),
      api.getLexicon(),
      api.vaultListWords(),
      api.vaultListKnownWords(),
    ]).then(([s, latest, lex, words, known]) => {
      setSettings(s);
      if (latest) setSubtitle(latest);
      setLexicon(lex);
      setSavedSet(new Set(words.map((w) => w.id)));
      setKnownSet(new Set(known));
    });

    const unsubs: Array<() => void> = [];
    void subscribeEvent<AppSettings>('holoyomi://settings-changed', setSettings).then((fn) =>
      unsubs.push(fn),
    );
    void subscribeEvent<SubtitleEvent>('holoyomi://subtitle', setSubtitle).then((fn) =>
      unsubs.push(fn),
    );
    void subscribeEvent<{ id: string }[]>('holoyomi://vault-updated', (words) => {
      setSavedSet(new Set(words.map((w) => w.id)));
    }).then((fn) => unsubs.push(fn));
    void subscribeEvent<string[]>('holoyomi://known-updated', (known) => {
      setKnownSet(new Set(known));
    }).then((fn) => unsubs.push(fn));

    return () => {
      for (const fn of unsubs) fn();
    };
  }, []);

  const lexiconIndex = useMemo(() => buildLexiconIndex(lexicon), [lexicon]);
  const tokens = useMemo(
    () => tokenizeWithLexicon(subtitle.original, lexiconIndex),
    [subtitle.original, lexiconIndex],
  );

  const handleToggleMode = async () => {
    const next = await api.toggleMode();
    setSettings(next);
    setActiveCard(null);
    setPinned(false);
  };

  const handleOpacityChange = (val: number) => {
    const next = { ...settings, bgOpacity: val };
    setSettings(next);
    void api.updateSettings(next);
  };

  const handleReplaySpeedChange = (speed: number) => {
    const next = { ...settings, replaySpeed: speed };
    setSettings(next);
    void api.updateSettings(next);
  };

  const handleDragStart = () => {
    if (isTauriRuntime()) {
      void getCurrentWindow().startDragging();
    }
  };

  const cancelHoverClose = () => {
    if (hoverCloseTimer.current) {
      clearTimeout(hoverCloseTimer.current);
      hoverCloseTimer.current = null;
    }
  };

  const scheduleHoverClose = () => {
    if (pinned) return;
    cancelHoverClose();
    hoverCloseTimer.current = setTimeout(() => {
      setActiveCard(null);
    }, 220);
  };

  const handleWordHover = (entry?: LexiconEntry) => {
    if (pinned || !entry) return;
    cancelHoverClose();
    setActiveCard(entry);
  };

  const handleWordClick = async (text: string, localEntry?: LexiconEntry) => {
    cancelHoverClose();
    setPinned(true);
    if (localEntry) {
      setActiveCard(localEntry);
      return;
    }
    setLoadingWord(text);
    try {
      const found = await api.lookupWord(text);
      if (found) {
        setActiveCard(found);
      } else {
        const translated = await api.translate(text, 'ja-en');
        setActiveCard({
          surface: text,
          reading: '',
          romaji: '',
          meaning: translated,
          category: 'vocab',
          note: 'Quick translation fallback.',
        });
      }
    } finally {
      setLoadingWord(null);
    }
  };

  const handleSaveActive = async () => {
    if (!activeCard) return;
    const list = await api.vaultSaveWord({
      word: activeCard.surface,
      reading: activeCard.reading,
      romaji: activeCard.romaji,
      meaning: activeCard.meaning,
      category: activeCard.category,
      note: activeCard.note,
      jlpt: activeCard.jlpt,
      exampleSentence: subtitle.original,
      sourceUrl: subtitle.sourceUrl,
      timestampSec: subtitle.timestampSec ?? null,
    });
    setSavedSet(new Set(list.map((w) => w.id)));
  };

  const handleToggleKnown = async () => {
    if (!activeCard) return;
    const key = activeCard.surface;
    const isKnown = knownSet.has(key);
    const updated = isKnown ? await api.vaultUnmarkKnown(key) : await api.vaultMarkKnown(key);
    setKnownSet(new Set(updated));
    if (!isKnown && !pinned) {
      setActiveCard(null);
    }
  };

  const isTranslate = settings.mode === 'translate';
  const glassOpacity = Math.max(0, Math.min(0.9, settings.bgOpacity));
  const hasGlassBorder = glassOpacity >= 0.12;

  return (
    <div
      className={`overlay-shell ${isTranslate ? 'mode-translate' : 'mode-learn'} ${
        activeCard ? 'card-open' : ''
      }`}
    >
      {/* Layer 2 (Quick Pill) & Layer 3 (Expanded Why? card) */}
      {!isTranslate && activeCard && (
        <div
          className="quick-pill-anchor"
          onMouseEnter={cancelHoverClose}
          onMouseLeave={scheduleHoverClose}
        >
          <WordCard
            entry={activeCard}
            exampleSentence={subtitle.original}
            isSaved={savedSet.has(activeCard.surface)}
            isKnown={knownSet.has(activeCard.surface)}
            replaySpeed={settings.replaySpeed}
            onReplaySpeedChange={handleReplaySpeedChange}
            onSave={handleSaveActive}
            onToggleKnown={handleToggleKnown}
            onClose={() => {
              setPinned(false);
              setActiveCard(null);
            }}
          />
        </div>
      )}

      {/* Layer 1: Translucent Liquid Glass Subtitle Pill */}
      <div
        className={`overlay-pill ${hasGlassBorder ? 'liquid-glass' : 'borderless-outline'}`}
        style={{
          backgroundColor: `rgba(15, 15, 15, ${glassOpacity})`,
          backdropFilter: hasGlassBorder ? 'blur(14px) saturate(135%)' : 'none',
          WebkitBackdropFilter: hasGlassBorder ? 'blur(14px) saturate(135%)' : 'none',
          fontSize: `${settings.fontSize}px`,
        }}
      >
        <div className="overlay-toolbar" onMouseDown={handleDragStart}>
          <div className="toolbar-left">
            <span className="drag-grip" title="Drag overlay">
              ⋮⋮
            </span>
            <button
              type="button"
              className={`mode-pill ${isTranslate ? 'active-translate' : 'active-learn'}`}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={handleToggleMode}
              title="Switch Translate ↔ Learn (Alt+Shift+M)"
            >
              {isTranslate ? 'Translate' : 'Learn'}
            </button>
          </div>

          <div
            className="toolbar-right"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <label className="mini-opacity" title={`Background opacity: ${Math.round(glassOpacity * 100)}%`}>
              <span>◐</span>
              <input
                type="range"
                min={0}
                max={90}
                step={5}
                value={Math.round(glassOpacity * 100)}
                onChange={(e) => handleOpacityChange(Number(e.target.value) / 100)}
              />
            </label>
            <button
              type="button"
              className="mini-icon-btn"
              onClick={() => void api.setClickThrough(!settings.clickThrough)}
              title={settings.clickThrough ? 'Disable click-through' : 'Enable click-through'}
            >
              {settings.clickThrough ? '🔒' : '🔓'}
            </button>
            <button
              type="button"
              className="mini-icon-btn"
              onClick={() => void api.showCompanionWindow()}
              title="Open Study Vault & Archive"
            >
              Vault
            </button>
          </div>
        </div>

        {isTranslate ? (
          <div className="translate-lines">
            <div className="crisp-en-line">{subtitle.translated || subtitle.original}</div>
            {subtitle.translated && (
              <div className="subtle-jp-line">{subtitle.original}</div>
            )}
          </div>
        ) : (
          <div className="learn-lines">
            <div className="glance-jp-line">
              {tokens.map((tok, i) => {
                if (!tok.isWord) {
                  return (
                    <span key={i} className="token-punct">
                      {tok.text}
                    </span>
                  );
                }

                const cue = getGlanceCue(tok.text, tok.entry, knownSet);
                const showRuby = shouldShowFurigana(
                  tok.text,
                  tok.entry,
                  knownSet,
                  settings.showFurigana,
                  settings.hideFuriganaForKnown,
                );
                const isSelected = activeCard?.surface === (tok.entry?.surface ?? tok.text);

                return (
                  <button
                    key={i}
                    type="button"
                    className={`glance-word cue-${cue} ${isSelected ? 'selected' : ''} ${
                      loadingWord === tok.text ? 'loading' : ''
                    }`}
                    onMouseEnter={() => handleWordHover(tok.entry)}
                    onMouseLeave={scheduleHoverClose}
                    onClick={() => void handleWordClick(tok.text, tok.entry)}
                  >
                    {showRuby ? (
                      <ruby>
                        {tok.text}
                        <rt>{tok.entry!.reading}</rt>
                      </ruby>
                    ) : (
                      tok.text
                    )}
                  </button>
                );
              })}
            </div>
            {subtitle.translated && <div className="crisp-en-learn">{subtitle.translated}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
