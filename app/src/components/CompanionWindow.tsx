import { useEffect, useMemo, useState } from 'react';
import { api, DEFAULT_SETTINGS, subscribeEvent } from '../api.ts';
import { getGlanceCue } from '../learning/mastery.ts';
import {
  buildLexiconIndex,
  buildQuizQuestions,
  chipCategoryClass,
  formatTimestamp,
  tokenizeWithLexicon,
} from '../learning/tokenizer.ts';
import type {
  AppSettings,
  ArchiveTranscript,
  AudioCaptureStatus,
  CaptionCue,
  LexiconEntry,
  ModelDownloadProgress,
  SavedWord,
  TranslatorProvider,
  VaultStats,
  WhisperModelSpec,
} from '../types.ts';
import { WordCard } from './WordCard.tsx';

type TabId = 'vault' | 'quiz' | 'archive' | 'settings';

export function CompanionWindow() {
  const [tab, setTab] = useState<TabId>('vault');
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [words, setWords] = useState<SavedWord[]>([]);
  const [knownWords, setKnownWords] = useState<string[]>([]);
  const [stats, setStats] = useState<VaultStats>({
    totalWords: 0,
    savedToday: 0,
    streakDays: 0,
    reviewedTotal: 0,
  });
  const [lexicon, setLexicon] = useState<LexiconEntry[]>([]);
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [toast, setToast] = useState('');

  // Quick Add custom word form
  const [newWord, setNewWord] = useState('');
  const [newReading, setNewReading] = useState('');
  const [newMeaning, setNewMeaning] = useState('');

  // Archive / VOD state
  const [ytUrl, setYtUrl] = useState('');
  const [archive, setArchive] = useState<ArchiveTranscript | null>(null);
  const [archiveError, setArchiveError] = useState('');
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [inspectedEntry, setInspectedEntry] = useState<{
    entry: LexiconEntry;
    sentence: string;
    ts?: number;
  } | null>(null);

  // Recap quiz state
  const [quizIndex, setQuizIndex] = useState(0);
  const [quizScore, setQuizScore] = useState(0);
  const [selectedAnswer, setSelectedAnswer] = useState<string | null>(null);

  // Audio & Whisper models
  const [audioStatus, setAudioStatus] = useState<AudioCaptureStatus | null>(null);
  const [models, setModels] = useState<WhisperModelSpec[]>([]);
  const [dlProgress, setDlProgress] = useState<ModelDownloadProgress | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2200);
  };

  useEffect(() => {
    void Promise.all([
      api.getSettings(),
      api.vaultListWords(),
      api.vaultListKnownWords(),
      api.vaultStats(),
      api.getLexicon(),
      api.audioStatus(),
      api.listWhisperModels(),
    ]).then(([s, w, known, st, lex, audio, mods]) => {
      setSettings(s);
      setWords(w);
      setKnownWords(known);
      setStats(st);
      setLexicon(lex);
      setAudioStatus(audio);
      setModels(mods);
    });

    const unsubs: Array<() => void> = [];
    void subscribeEvent<AppSettings>('holoyomi://settings-changed', setSettings).then((f) =>
      unsubs.push(f),
    );
    void subscribeEvent<SavedWord[]>('holoyomi://vault-updated', (next) => {
      setWords(next);
      void api.vaultStats().then(setStats);
    }).then((f) => unsubs.push(f));
    void subscribeEvent<string[]>('holoyomi://known-updated', setKnownWords).then((f) =>
      unsubs.push(f),
    );
    void api
      .onModelProgress((prog) => {
        setDlProgress(prog);
        if (prog.status === 'done') {
          void api.listWhisperModels().then(setModels);
        }
      })
      .then((f) => unsubs.push(f));

    return () => {
      for (const f of unsubs) f();
    };
  }, []);

  const lexiconIndex = useMemo(() => buildLexiconIndex(lexicon), [lexicon]);
  const quizQuestions = useMemo(() => buildQuizQuestions(words), [words]);
  const savedIds = useMemo(() => new Set(words.map((w) => w.id)), [words]);
  const knownSet = useMemo(() => new Set(knownWords), [knownWords]);

  const filteredWords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return words.filter((w) => {
      if (catFilter !== 'all' && w.category !== catFilter) return false;
      if (!q) return true;
      return (
        w.word.toLowerCase().includes(q) ||
        w.reading.toLowerCase().includes(q) ||
        w.meaning.toLowerCase().includes(q) ||
        w.personalNote.toLowerCase().includes(q)
      );
    });
  }, [words, search, catFilter]);

  const handleToggleMode = async () => {
    const next = await api.toggleMode();
    setSettings(next);
    showToast(`Switched to ${next.mode === 'learn' ? 'Learn' : 'Translate'} Mode`);
  };

  const handleAddWord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWord.trim() || !newMeaning.trim()) return;
    const list = await api.vaultSaveWord({
      word: newWord.trim(),
      reading: newReading.trim(),
      romaji: '',
      meaning: newMeaning.trim(),
      category: 'vocab',
    });
    setWords(list);
    setStats(await api.vaultStats());
    setNewWord('');
    setNewReading('');
    setNewMeaning('');
    showToast('Added word to Study Vault');
  };

  const handleExportCsv = async () => {
    const csv = await api.vaultExportAnkiCsv();
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'holoyomi-study-vault-anki.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Exported Anki CSV!');
  };

  const handleFetchArchive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ytUrl.trim()) return;
    setArchiveLoading(true);
    setArchiveError('');
    try {
      const data = await api.fetchArchiveCaptions(ytUrl.trim(), 'ja');
      setArchive(data);
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : String(err));
    } finally {
      setArchiveLoading(false);
    }
  };

  const handleSendCueToOverlay = async (cue: CaptionCue) => {
    let translated = cue.translated;
    if (!translated) {
      try {
        translated = await api.translate(cue.text, 'ja-en');
        setArchive((prev) =>
          prev
            ? {
                ...prev,
                cues: prev.cues.map((c) => (c.index === cue.index ? { ...c, translated } : c)),
              }
            : prev,
        );
      } catch {
        translated = '';
      }
    }
    await api.publishSubtitle({
      seq: Date.now(),
      original: cue.text,
      translated: translated ?? '',
      direction: 'ja-en',
      sourceUrl: archive?.sourceUrl,
      timestampSec: cue.startSec,
    });
    showToast('Sent cue to floating overlay');
  };

  const handleAnswerQuiz = async (choice: string) => {
    const current = quizQuestions[quizIndex];
    if (!current || selectedAnswer) return;
    setSelectedAnswer(choice);
    if (choice === current.target.meaning) {
      setQuizScore((s) => s + 1);
    }
    setStats(await api.vaultMarkReviewed(current.target.id));
  };

  const handleSaveSettings = async (patch: Partial<AppSettings>) => {
    const next = await api.updateSettings({ ...settings, ...patch });
    setSettings(next);
    showToast('Settings saved');
  };

  const currentQuestion = quizQuestions[quizIndex];

  return (
    <div className="companion-app">
      <header className="top-bar">
        <div className="brand">
          <span className="brand-badge">HY</span>
          <div>
            <h1>Holoyomi Desktop</h1>
            <p>Lightweight VTuber translation &amp; Japanese Study Vault</p>
          </div>
        </div>

        <div className="top-actions">
          <span className="streak-pill" title="Daily study streak">
            🔥 {stats.streakDays}d streak
          </span>
          <span className="streak-pill today">+{stats.savedToday} today</span>
          <button
            type="button"
            className={`mode-switch ${settings.mode === 'learn' ? 'is-learn' : 'is-translate'}`}
            onClick={handleToggleMode}
            title="Alt+Shift+M"
          >
            {settings.mode === 'learn' ? '● Learn Mode' : '● Translate Mode'}
          </button>
        </div>
      </header>

      <nav className="tabs">
        <button className={tab === 'vault' ? 'active' : ''} onClick={() => setTab('vault')}>
          Study Vault ({stats.totalWords})
        </button>
        <button className={tab === 'quiz' ? 'active' : ''} onClick={() => setTab('quiz')}>
          Stream Recap Quiz
        </button>
        <button className={tab === 'archive' ? 'active' : ''} onClick={() => setTab('archive')}>
          Archive / VOD Scanner
        </button>
        <button className={tab === 'settings' ? 'active' : ''} onClick={() => setTab('settings')}>
          Models &amp; Settings
        </button>
        {toast && <span className="toast-inline">{toast}</span>}
      </nav>

      <main className="panel-content">
        {/* STUDY VAULT */}
        {tab === 'vault' && (
          <div className="stack-lg">
            <form className="quick-add-card" onSubmit={handleAddWord}>
              <input
                placeholder="Word (e.g. 草)"
                value={newWord}
                onChange={(e) => setNewWord(e.target.value)}
              />
              <input
                placeholder="Reading (くさ)"
                value={newReading}
                onChange={(e) => setNewReading(e.target.value)}
              />
              <input
                placeholder="Meaning (LOL / hilarious)"
                value={newMeaning}
                onChange={(e) => setNewMeaning(e.target.value)}
              />
              <button type="submit" className="btn-primary">
                + Add Word
              </button>
            </form>

            <div className="filter-bar">
              <input
                className="search-input"
                placeholder="Search saved words, notes, or meanings..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
                <option value="all">All categories</option>
                <option value="slang">Slang</option>
                <option value="vtuber">VTuber</option>
                <option value="stream">Stream</option>
                <option value="grammar">Grammar</option>
                <option value="vocab">Vocab</option>
              </select>
              <button className="btn-secondary" onClick={handleExportCsv}>
                Export Anki CSV
              </button>
            </div>

            <div className="vault-grid">
              {filteredWords.length === 0 ? (
                <div className="empty-state">
                  No words match yet. Click words in Learn Mode or add one above!
                </div>
              ) : (
                filteredWords.map((w) => {
                  const isKnown = knownSet.has(w.word);
                  return (
                    <article key={w.id} className="vault-card">
                      <div className="vault-card-head">
                        <div>
                          <div className="vault-word">{w.word}</div>
                          <div className="vault-reading">
                            {w.reading} {w.romaji ? `(${w.romaji})` : ''}
                          </div>
                        </div>
                        <div className="badge-row">
                          <span className={`badge ${chipCategoryClass(w.category)}`}>{w.category}</span>
                          <button
                            className="icon-close"
                            onClick={async () => setWords(await api.vaultDeleteWord(w.id))}
                            title="Delete word"
                          >
                            ×
                          </button>
                        </div>
                      </div>

                      <div className="vault-meaning">{w.meaning}</div>
                      {w.note && <div className="vault-note">{w.note}</div>}
                      {w.exampleSentence && <div className="vault-example">“{w.exampleSentence}”</div>}

                      {editingNoteId === w.id ? (
                        <div className="note-editor">
                          <input
                            value={noteDraft}
                            onChange={(e) => setNoteDraft(e.target.value)}
                            placeholder="Add your personal study note..."
                          />
                          <button
                            className="btn-primary small"
                            onClick={async () => {
                              setWords(await api.vaultUpdateNote(w.id, noteDraft));
                              setEditingNoteId(null);
                              showToast('Note updated');
                            }}
                          >
                            Save
                          </button>
                        </div>
                      ) : (
                        <div className="vault-footer">
                          <span className="personal-note">
                            {w.personalNote ? `📝 ${w.personalNote}` : 'No personal note'}
                          </span>
                          <div className="footer-mini-actions">
                            <button
                              className="link-btn"
                              onClick={async () => {
                                const updated = isKnown
                                  ? await api.vaultUnmarkKnown(w.word)
                                  : await api.vaultMarkKnown(w.word);
                                setKnownWords(updated);
                                showToast(
                                  isKnown ? 'Word moved back to active learning' : 'Marked as mastered!',
                                );
                              }}
                            >
                              {isKnown ? 'Reset' : 'Got it'}
                            </button>
                            <button
                              className="link-btn"
                              onClick={() => {
                                setEditingNoteId(w.id);
                                setNoteDraft(w.personalNote);
                              }}
                            >
                              Edit Note
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>

            {/* Mastered ("Got it") Words Section */}
            <section className="settings-card">
              <div className="mastered-header">
                <div>
                  <h3>✓ Mastered Words ({knownWords.length})</h3>
                  <p className="muted">
                    Underlines fade off automatically for words marked “Got it”. Reset any word to highlight it again.
                  </p>
                </div>
              </div>
              {knownWords.length === 0 ? (
                <div className="muted">Click “Got it” on any word in the overlay to take the training wheels off.</div>
              ) : (
                <div className="mastered-chips">
                  {knownWords.map((word) => (
                    <span key={word} className="mastered-chip">
                      {word}
                      <button
                        type="button"
                        title={`Reset "${word}"`}
                        onClick={async () => {
                          setKnownWords(await api.vaultUnmarkKnown(word));
                          showToast(`Reset “${word}” — underlines restored`);
                        }}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* STREAM RECAP QUIZ */}
        {tab === 'quiz' && (
          <div className="quiz-container">
            {quizQuestions.length === 0 ? (
              <div className="empty-state">
                Save at least 2 words in your Study Vault to unlock Stream Recap quizzes!
              </div>
            ) : quizIndex >= quizQuestions.length ? (
              <div className="quiz-card done">
                <h2>🎉 Recap Complete!</h2>
                <p className="quiz-big-score">
                  {quizScore} / {quizQuestions.length}
                </p>
                <p className="muted">Streak updated — keep watching &amp; saving VTuber slang!</p>
                <button
                  className="btn-primary"
                  onClick={() => {
                    setQuizIndex(0);
                    setQuizScore(0);
                    setSelectedAnswer(null);
                  }}
                >
                  Play Again
                </button>
              </div>
            ) : (
              <div className="quiz-card">
                <div className="quiz-meta">
                  <span>
                    Question {quizIndex + 1} of {quizQuestions.length}
                  </span>
                  <span>Score: {quizScore}</span>
                </div>
                <div className="quiz-word">{currentQuestion.target.word}</div>
                {currentQuestion.target.reading && (
                  <div className="quiz-reading">{currentQuestion.target.reading}</div>
                )}
                <div className="quiz-options">
                  {currentQuestion.options.map((opt) => {
                    const isCorrect = opt === currentQuestion.target.meaning;
                    const isPicked = opt === selectedAnswer;
                    let cls = 'quiz-option';
                    if (selectedAnswer) {
                      if (isCorrect) cls += ' correct';
                      else if (isPicked) cls += ' wrong';
                    }
                    return (
                      <button
                        key={opt}
                        className={cls}
                        onClick={() => void handleAnswerQuiz(opt)}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
                {selectedAnswer && (
                  <button
                    className="btn-primary"
                    onClick={() => {
                      setQuizIndex((i) => i + 1);
                      setSelectedAnswer(null);
                    }}
                  >
                    {quizIndex + 1 < quizQuestions.length ? 'Next Question →' : 'See Score'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* ARCHIVE / VOD SCANNER */}
        {tab === 'archive' && (
          <div className="stack-lg">
            <form className="quick-add-card archive-form" onSubmit={handleFetchArchive}>
              <input
                placeholder="Paste any YouTube VOD or clip URL (checks Japanese captions first)..."
                value={ytUrl}
                onChange={(e) => setYtUrl(e.target.value)}
              />
              <button type="submit" className="btn-primary" disabled={archiveLoading}>
                {archiveLoading ? 'Scanning...' : 'Load Captions'}
              </button>
            </form>

            {archiveError && <div className="error-box">{archiveError}</div>}

            {inspectedEntry && (
              <WordCard
                entry={inspectedEntry.entry}
                exampleSentence={inspectedEntry.sentence}
                isSaved={savedIds.has(inspectedEntry.entry.surface)}
                isKnown={knownSet.has(inspectedEntry.entry.surface)}
                defaultExpanded
                replaySpeed={settings.replaySpeed}
                onReplaySpeedChange={(speed) => void handleSaveSettings({ replaySpeed: speed })}
                onSave={async () => {
                  const list = await api.vaultSaveWord({
                    word: inspectedEntry.entry.surface,
                    reading: inspectedEntry.entry.reading,
                    romaji: inspectedEntry.entry.romaji,
                    meaning: inspectedEntry.entry.meaning,
                    category: inspectedEntry.entry.category,
                    note: inspectedEntry.entry.note,
                    jlpt: inspectedEntry.entry.jlpt,
                    exampleSentence: inspectedEntry.sentence,
                    sourceUrl: archive?.sourceUrl,
                    timestampSec: inspectedEntry.ts ?? null,
                  });
                  setWords(list);
                  setStats(await api.vaultStats());
                }}
                onToggleKnown={async () => {
                  const key = inspectedEntry.entry.surface;
                  const updated = knownSet.has(key)
                    ? await api.vaultUnmarkKnown(key)
                    : await api.vaultMarkKnown(key);
                  setKnownWords(updated);
                }}
                onClose={() => setInspectedEntry(null)}
              />
            )}

            {archive && (
              <div className="archive-list">
                <div className="muted">
                  Loaded <strong>{archive.cues.length}</strong> cues ({archive.languageCode} ·{' '}
                  {archive.sourceKind}) — click a cue to send it to the floating overlay, or tap any
                  word to inspect!
                </div>
                {archive.cues.slice(0, 80).map((cue) => {
                  const cueTokens = tokenizeWithLexicon(cue.text, lexiconIndex);
                  return (
                    <div key={cue.index} className="cue-row">
                      <span className="cue-time">{formatTimestamp(cue.startSec)}</span>
                      <div className="cue-body">
                        <div className="cue-tokens">
                          {cueTokens.map((t, i) => {
                            if (!t.isWord) return <span key={i}>{t.text}</span>;
                            const cueType = getGlanceCue(t.text, t.entry, knownSet);
                            return (
                              <button
                                key={i}
                                type="button"
                                className={`glance-word compact cue-${cueType}`}
                                onClick={async () => {
                                  const found = t.entry ?? (await api.lookupWord(t.text));
                                  setInspectedEntry({
                                    entry: found ?? {
                                      surface: t.text,
                                      reading: '',
                                      romaji: '',
                                      meaning: await api.translate(t.text, 'ja-en'),
                                      category: 'vocab',
                                    },
                                    sentence: cue.text,
                                    ts: cue.startSec,
                                  });
                                }}
                              >
                                {t.text}
                              </button>
                            );
                          })}
                        </div>
                        {cue.translated && <div className="cue-en">{cue.translated}</div>}
                      </div>
                      <button
                        type="button"
                        className="btn-secondary small"
                        onClick={() => void handleSendCueToOverlay(cue)}
                      >
                        Send
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* SETTINGS & LAZY WHISPER MODELS */}
        {tab === 'settings' && (
          <div className="settings-grid">
            <section className="settings-card">
              <h3>Overlay &amp; Progressive Learning</h3>
              <label className="field-toggle">
                <input
                  type="checkbox"
                  checked={settings.showFurigana}
                  onChange={(e) => void handleSaveSettings({ showFurigana: e.target.checked })}
                />
                <span>Show furigana readings above kanji in Learn Mode</span>
              </label>
              <label className="field-toggle">
                <input
                  type="checkbox"
                  checked={settings.hideFuriganaForKnown}
                  onChange={(e) =>
                    void handleSaveSettings({ hideFuriganaForKnown: e.target.checked })
                  }
                />
                <span>Hide furigana on mastered (“Got it”) words</span>
              </label>
              <label className="field-toggle">
                <input
                  type="checkbox"
                  checked={settings.autoPauseOnInspect}
                  onChange={(e) =>
                    void handleSaveSettings({ autoPauseOnInspect: e.target.checked })
                  }
                />
                <span>Auto-pause when inspecting words</span>
              </label>
              <label className="field-range">
                <span>Font Size: {settings.fontSize}px</span>
                <input
                  type="range"
                  min={16}
                  max={36}
                  value={settings.fontSize}
                  onChange={(e) =>
                    void handleSaveSettings({ fontSize: Number(e.target.value) })
                  }
                />
              </label>
              <label className="field-range">
                <span>
                  Glass Opacity: {Math.round(settings.bgOpacity * 100)}% (0% = outlined text → 90% = dark glass)
                </span>
                <input
                  type="range"
                  min={0}
                  max={90}
                  step={5}
                  value={Math.round(settings.bgOpacity * 100)}
                  onChange={(e) =>
                    void handleSaveSettings({ bgOpacity: Number(e.target.value) / 100 })
                  }
                />
              </label>
              <p className="muted">
                Global hotkey: <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>M</kbd> toggles{' '}
                <strong>Translate ↔ Learn</strong> anywhere on Windows.
              </p>
            </section>

            <section className="settings-card">
              <h3>WASAPI Loopback &amp; Local Whisper</h3>
              <p className="muted">{audioStatus?.message}</p>
              <div className="model-list">
                {models.map((m) => (
                  <div key={m.id} className="model-row">
                    <div>
                      <strong>{m.label}</strong>
                      <div className="muted">{m.sizeMb} MB · lazy download</div>
                    </div>
                    {m.downloaded ? (
                      <span className="badge chip-vocab">Ready</span>
                    ) : (
                      <button
                        className="btn-secondary small"
                        onClick={() => void api.downloadWhisperModel(m.id)}
                      >
                        Download
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {dlProgress && (
                <div className="progress-box">
                  <div>
                    {dlProgress.modelId}: {dlProgress.status}{' '}
                    {dlProgress.percent !== null ? `(${dlProgress.percent.toFixed(1)}%)` : ''}
                  </div>
                  {dlProgress.status === 'downloading' && (
                    <button
                      className="link-btn"
                      onClick={() => void api.cancelWhisperDownload()}
                    >
                      Pause
                    </button>
                  )}
                </div>
              )}
            </section>

            <section className="settings-card full-span">
              <details>
                <summary className="adv-summary">
                  Advanced (Optional): BYOK Translation Providers
                </summary>
                <div className="adv-grid">
                  <label className="field-block">
                    <span>Translator Provider</span>
                    <select
                      value={settings.translatorProvider}
                      onChange={(e) =>
                        void handleSaveSettings({
                          translatorProvider: e.target.value as TranslatorProvider,
                        })
                      }
                    >
                      <option value="free">Zero-Setup Free (Default — no key required)</option>
                      <option value="deepl">DeepL API v2</option>
                      <option value="gemini">Google Gemini</option>
                      <option value="openai">OpenAI-Compatible Chat API</option>
                    </select>
                  </label>
                  {settings.translatorProvider === 'deepl' && (
                    <label className="field-block">
                      <span>DeepL API Key</span>
                      <input
                        type="password"
                        value={settings.deeplApiKey}
                        onChange={(e) => void handleSaveSettings({ deeplApiKey: e.target.value })}
                      />
                    </label>
                  )}
                  {settings.translatorProvider === 'gemini' && (
                    <label className="field-block">
                      <span>Gemini API Key</span>
                      <input
                        type="password"
                        value={settings.geminiApiKey}
                        onChange={(e) => void handleSaveSettings({ geminiApiKey: e.target.value })}
                      />
                    </label>
                  )}
                  {settings.translatorProvider === 'openai' && (
                    <label className="field-block">
                      <span>OpenAI-Compatible API Key</span>
                      <input
                        type="password"
                        value={settings.openaiApiKey}
                        onChange={(e) => void handleSaveSettings({ openaiApiKey: e.target.value })}
                      />
                    </label>
                  )}
                </div>
              </details>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
