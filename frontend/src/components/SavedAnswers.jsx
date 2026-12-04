import React, { useEffect, useRef, useState } from 'react';
import { Bookmark, Clock3, MessageCircle, Search, Trash2 } from 'lucide-react';
import { api } from '../services/api.js';

const formatSavedDate = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Saved date unavailable' : date.toLocaleString();
};

export default function SavedAnswers({ onOpenConversation, onAuthError, onAnswersLoaded, onRemove }) {
  const [answers, setAnswers] = useState([]);
  const [search, setSearch] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [removingId, setRemovingId] = useState(null);
  const requestIdRef = useRef(0);
  const onAuthErrorRef = useRef(onAuthError);
  const onAnswersLoadedRef = useRef(onAnswersLoaded);

  useEffect(() => {
    onAuthErrorRef.current = onAuthError;
    onAnswersLoadedRef.current = onAnswersLoaded;
  }, [onAuthError, onAnswersLoaded]);

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    const timeoutId = window.setTimeout(async () => {
      setIsLoading(true);
      setError('');
      try {
        const result = await api.listSavedAnswers(search.trim());
        if (requestId !== requestIdRef.current) return;
        if (result?.authError) {
          onAuthErrorRef.current();
          return;
        }
        setAnswers(result);
        onAnswersLoadedRef.current(result, !search.trim());
      } catch (requestError) {
        if (requestId === requestIdRef.current) {
          setError(requestError.message || 'Could not load saved answers.');
        }
      } finally {
        if (requestId === requestIdRef.current) setIsLoading(false);
      }
    }, search ? 250 : 0);
    return () => window.clearTimeout(timeoutId);
  }, [search]);

  const removeAnswer = async answer => {
    setRemovingId(answer.id);
    setError('');
    try {
      const result = await onRemove(answer.id);
      if (result?.authError) return;
      setAnswers(previous => previous.filter(item => item.id !== answer.id));
    } catch (removeError) {
      setError(removeError.message || 'Could not remove this saved answer.');
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <section className="saved-answers-pane" aria-labelledby="saved-answers-heading">
      <header className="saved-answers-header">
        <div>
          <h2 id="saved-answers-heading"><Bookmark size={20} /> Saved Answers</h2>
          <p>Your bookmarked assistant answers, synced to your account.</p>
        </div>
        <label className="saved-answers-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Search saved answers..."
            aria-label="Search saved answers"
          />
        </label>
      </header>
      {error && <p className="saved-answers-error" role="alert">{error}</p>}
      {isLoading ? (
        <p className="saved-answers-message" role="status">Loading saved answers...</p>
      ) : answers.length === 0 ? (
        <div className="saved-answers-empty">
          <Bookmark size={28} />
          <h3>{search.trim() ? 'No matching saved answers' : 'No saved answers yet'}</h3>
          <p>{search.trim() ? 'Try another search.' : 'Use “Save answer” beneath an assistant response to keep it here.'}</p>
        </div>
      ) : (
        <div className="saved-answers-list">
          {answers.map(answer => (
            <article className="saved-answer-card" key={answer.id}>
              <div className="saved-answer-meta">
                <span><Clock3 size={14} /> Saved {formatSavedDate(answer.savedAt)}</span>
                {answer.conversationTitle && (
                  answer.conversationAvailable ? (
                    <button
                      type="button"
                      className="saved-answer-context"
                      onClick={() => onOpenConversation(answer.conversationId)}
                      title="Open original conversation"
                    >
                      <MessageCircle size={14} /> {answer.conversationTitle}
                    </button>
                  ) : (
                    <span className="saved-answer-context unavailable">
                      <MessageCircle size={14} /> {answer.conversationTitle} · conversation deleted
                    </span>
                  )
                )}
              </div>
              <p className="saved-answer-content">{answer.answer}</p>
              {answer.metadata?.category && (
                <span className="saved-answer-category">{answer.metadata.category}</span>
              )}
              <div className="saved-answer-actions">
                <button
                  type="button"
                  onClick={() => removeAnswer(answer)}
                  disabled={removingId === answer.id}
                  aria-label="Remove saved answer"
                >
                  <Trash2 size={15} /> {removingId === answer.id ? 'Removing…' : 'Remove'}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
