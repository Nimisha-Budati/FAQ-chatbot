import React, { useState } from 'react';
import FeedbackButtons from './FeedbackButtons.jsx';
import MarkdownContent from './MarkdownContent.jsx';
import { Bookmark, BookmarkCheck, Bot, Check, Copy, FileText, RefreshCw, UserRound } from 'lucide-react';

export default function Message({
  message,
  onFeedback,
  savedAnswer,
  onToggleBookmark,
  bookmarkBusy,
  onRegenerate,
  isGenerating = false
}) {
  const [bookmarkError, setBookmarkError] = useState('');
  const [bookmarkStatus, setBookmarkStatus] = useState('');
  const [copied, setCopied] = useState(false);
  const isUser = message.sender === 'user';
  const canBookmark = !isUser && message.id && message.category !== 'System' && onToggleBookmark;
  const canRegenerate = !isUser && message.id && message.category !== 'System' && message.category !== 'Summary' && onRegenerate;
  const sources = Array.isArray(message.sources) ? message.sources : [];

  const toggleBookmark = async () => {
    setBookmarkError('');
    setBookmarkStatus('');
    try {
      const result = await onToggleBookmark(message, savedAnswer);
      if (result?.ignored) return;
      setBookmarkStatus(savedAnswer ? 'Answer removed from Saved Answers.' : 'Answer saved to Saved Answers.');
    } catch (error) {
      setBookmarkError(error.message || 'Could not update saved answer.');
    }
  };

  const handleCopy = async () => {
    if (!message.text || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(message.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (error) {
      console.error('Could not copy response text:', error);
    }
  };

  return (
    <div className={`message ${isUser ? 'user-message' : 'bot-message'}`}>
      {/* Distinct avatars keep speaker identity clear. */}
      <div className="avatar" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {isUser ? (
          <UserRound size={18} strokeWidth={2} />
        ) : (
          <Bot size={18} strokeWidth={1.8} />
        )}
      </div>
      <div className="message-content-wrapper">
        <div className="message-content">
          {isUser ? (
            <p className="message-text">{message.text}</p>
          ) : (
            <MarkdownContent text={message.text} />
          )}
          {!isUser && message.confidence !== undefined && message.confidence !== null && (
            <div className="meta-badge-container">
              <span className={`confidence-badge ${message.confidence >= 75 ? 'badge-high' : 'badge-low'}`}>
                Match: {message.confidence}%
              </span>
              {message.category && message.category !== 'None' && (
                <span className="category-badge">{message.category}</span>
              )}
            </div>
          )}
          {!isUser && sources.length > 0 && (
            <div className="message-sources-box" aria-label="Retrieved knowledge sources">
              <span className="message-sources-title">Sources</span>
              <ul className="message-sources-list">
                {sources.map((source, index) => (
                  <li key={`${source.question || source.filename || 'src'}-${index}`}>
                    <FileText size={12} />
                    {source.question
                      ? `${source.question} (${source.confidence ?? ''}% match)`
                      : `${source.filename || 'Document'}${source.pageNumber ? ` · Page ${source.pageNumber}` : ''}`}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        {!isUser && (
          <>
            <div className="message-action-row">
              <FeedbackButtons
                savedFeedback={message.feedbackStatus}
                onFeedbackSubmit={(type) => onFeedback(message.id, message.userQuery, message.text, type)}
              />
              <button
                type="button"
                className={`message-utility-button ${copied ? 'is-copied' : ''}`}
                onClick={handleCopy}
                aria-label="Copy answer"
                title="Copy answer"
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
              {canRegenerate && (
                <button
                  type="button"
                  className="message-utility-button"
                  onClick={() => onRegenerate(message)}
                  disabled={isGenerating}
                  aria-label="Regenerate response"
                  title="Regenerate response"
                >
                  <RefreshCw size={14} className={isGenerating ? 'document-spinner' : ''} />
                  <span>Regenerate</span>
                </button>
              )}
              {canBookmark && (
                <button
                  type="button"
                  className={`bookmark-answer-button ${savedAnswer ? 'is-saved' : ''}`}
                  onClick={toggleBookmark}
                  disabled={bookmarkBusy}
                  aria-label={savedAnswer ? 'Remove saved answer' : 'Save answer'}
                  aria-pressed={Boolean(savedAnswer)}
                  title={savedAnswer ? 'Remove saved answer' : 'Save answer'}
                >
                  {savedAnswer ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
                  <span>{savedAnswer ? 'Saved' : 'Save answer'}</span>
                </button>
              )}
            </div>
            {bookmarkError && <p className="bookmark-inline-error" role="status">{bookmarkError}</p>}
            {bookmarkStatus && <p className="bookmark-inline-status" role="status">{bookmarkStatus}</p>}
          </>
        )}
      </div>
    </div>
  );
}