import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, CheckCircle2, Copy, FileText, LoaderCircle, RotateCcw, Search, Trash2, Upload } from 'lucide-react';
import { api } from '../services/api.js';
import MarkdownContent from './MarkdownContent.jsx';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const STATUS_POLL_INTERVAL_MS = 1500;

const formatFileSize = bytes => {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const getDocumentStatusMeta = status => {
  if (status === 'processing') return { label: 'Processing', className: 'is-processing' };
  if (status === 'failed') return { label: 'Failed', className: 'is-failed' };
  return { label: 'Ready', className: 'is-ready' };
};

export default function DocumentLibrary({ onAuthError }) {
  const [documents, setDocuments] = useState([]);
  const [search, setSearch] = useState('');
  const [questions, setQuestions] = useState({});
  const [answers, setAnswers] = useState({});
  const [histories, setHistories] = useState({});
  const [copiedDocId, setCopiedDocId] = useState(null);
  const [loadingId, setLoadingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const fileInputRef = useRef(null);
  const requestIdRef = useRef(0);
  const onAuthErrorRef = useRef(onAuthError);
  const pollInFlightRef = useRef(false);

  useEffect(() => {
    onAuthErrorRef.current = onAuthError;
  }, [onAuthError]);

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    const timeoutId = window.setTimeout(async () => {
      setIsLoading(true);
      setError('');
      try {
        const result = await api.listDocuments(search.trim());
        if (requestId !== requestIdRef.current) return;
        if (result?.authError) {
          onAuthErrorRef.current();
          return;
        }
        setDocuments(result);
      } catch (requestError) {
        if (requestId === requestIdRef.current) {
          setError(requestError.message || 'Could not load your documents.');
        }
      } finally {
        if (requestId === requestIdRef.current) setIsLoading(false);
      }
    }, search.trim() ? 250 : 0);
    return () => window.clearTimeout(timeoutId);
  }, [search]);

  const processingIdsKey = documents
    .filter(document => document.status === 'processing')
    .map(document => document.id)
    .join(',');

  useEffect(() => {
    if (!processingIdsKey) return undefined;
    const processingIds = processingIdsKey.split(',').filter(Boolean);
    let cancelled = false;

    const pollProcessingDocuments = async () => {
      if (pollInFlightRef.current || cancelled) return;
      pollInFlightRef.current = true;
      try {
        const results = await Promise.all(
          processingIds.map(async id => {
            try {
              const updated = await api.getDocument(id);
              return { id, updated };
            } catch (pollError) {
              return { id, error: pollError };
            }
          })
        );
        if (cancelled) return;

        if (results.some(item => item.updated?.authError)) {
          onAuthErrorRef.current();
          return;
        }

        const updatesById = new Map();
        const removedIds = new Set();
        let readyFilename = '';

        for (const item of results) {
          if (item.error?.status === 404) {
            removedIds.add(item.id);
          } else if (item.updated) {
            updatesById.set(item.id, item.updated);
            if (item.updated.status === 'ready') {
              readyFilename = item.updated.filename;
            }
          }
        }

        if (updatesById.size > 0 || removedIds.size > 0) {
          setDocuments(previous => previous
            .filter(document => !removedIds.has(document.id))
            .map(document => updatesById.get(document.id) || document));
        }

        if (readyFilename) {
          setNotice(`${readyFilename} is ready for questions.`);
        }
      } finally {
        pollInFlightRef.current = false;
      }
    };

    const intervalId = window.setInterval(pollProcessingDocuments, STATUS_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [processingIdsKey]);

  const uploadFile = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError('');
    setNotice('');
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setError('Choose a PDF file.');
      event.target.value = '';
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError('PDF files must be 10 MB or smaller.');
      event.target.value = '';
      return;
    }

    setIsUploading(true);
    try {
      const result = await api.uploadDocument(file);
      if (result?.authError) {
        onAuthErrorRef.current();
        return;
      }
      setDocuments(previous => [result, ...previous.filter(document => document.id !== result.id)]);
      setAnswers(previous => {
        const next = { ...previous };
        delete next[result.id];
        return next;
      });
      setHistories(previous => {
        const next = { ...previous };
        delete next[result.id];
        return next;
      });
      setNotice(
        result.status === 'processing'
          ? `${result.filename} uploaded. Indexing passages in the background…`
          : `${result.filename} is ready for questions.`
      );
      setSearch('');
    } catch (uploadError) {
      setError(uploadError.message || 'Could not upload this PDF.');
    } finally {
      setIsUploading(false);
      event.target.value = '';
    }
  };

  const askQuestion = async (event, document) => {
    event.preventDefault();
    if (document.status === 'processing') return;
    const question = (questions[document.id] || '').trim();
    if (!question || loadingId) return;
    setError('');
    setNotice('');
    setLoadingId(document.id);
    const history = histories[document.id] || [];
    try {
      const result = await api.askDocumentQuestion(document.id, question, history);
      if (result?.authError) {
        onAuthErrorRef.current();
        return;
      }
      setAnswers(previous => ({ ...previous, [document.id]: result }));
      if (result?.answer) {
        setHistories(previous => ({
          ...previous,
          [document.id]: [
            ...(previous[document.id] || []),
            { role: 'user', text: question },
            { role: 'assistant', text: result.answer }
          ].slice(-6)
        }));
      }
    } catch (questionError) {
      setError(questionError.message || 'Could not answer from this document.');
    } finally {
      setLoadingId(null);
    }
  };

  const clearDocumentHistory = documentId => {
    setHistories(previous => {
      const next = { ...previous };
      delete next[documentId];
      return next;
    });
    setAnswers(previous => {
      const next = { ...previous };
      delete next[documentId];
      return next;
    });
  };

  const copyDocumentAnswer = async (documentId, text) => {
    if (!text || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedDocId(documentId);
      window.setTimeout(() => {
        setCopiedDocId(current => (current === documentId ? null : current));
      }, 1800);
    } catch (copyError) {
      console.error('Could not copy document answer:', copyError);
    }
  };

  const deleteDocument = async document => {
    if (!window.confirm(`Delete "${document.filename}" and its indexed content?`)) return;
    setError('');
    setNotice('');
    setDeletingId(document.id);
    try {
      const result = await api.deleteDocument(document.id);
      if (result?.authError) {
        onAuthErrorRef.current();
        return;
      }
      setDocuments(previous => previous.filter(item => item.id !== document.id));
      setAnswers(previous => {
        const next = { ...previous };
        delete next[document.id];
        return next;
      });
      setHistories(previous => {
        const next = { ...previous };
        delete next[document.id];
        return next;
      });
      setNotice(`${document.filename} was deleted.`);
    } catch (deleteError) {
      setError(deleteError.message || 'Could not delete this document.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="document-library-pane" aria-labelledby="document-library-heading">
      <header className="document-library-header">
        <div>
          <h2 id="document-library-heading"><FileText size={20} /> Document Q&amp;A</h2>
          <p>Upload private PDFs and ask questions answered with passages from the source.</p>
        </div>
        <label className={`document-upload-button ${isUploading ? 'is-busy' : ''}`}>
          {isUploading ? <LoaderCircle className="document-spinner" size={16} /> : <Upload size={16} />}
          {isUploading ? 'Uploading PDF…' : 'Upload PDF'}
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            onChange={uploadFile}
            disabled={isUploading}
            aria-label="Upload a PDF document"
          />
        </label>
      </header>

      <p className="document-library-hint">
        Text-based PDFs up to 10 MB and 300 pages are supported. Scanned/image-only PDFs need OCR and cannot be indexed.
      </p>
      {error && <p className="document-library-alert" role="alert">{error}</p>}
      {notice && <p className="document-library-notice" role="status">{notice}</p>}

      <label className="document-library-search">
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          value={search}
          onChange={event => setSearch(event.target.value)}
          placeholder="Search document names or text…"
          aria-label="Search your documents"
        />
      </label>

      {isLoading ? (
        <p className="document-library-message" role="status">Loading your documents…</p>
      ) : documents.length === 0 ? (
        <div className="document-library-empty">
          <FileText size={30} />
          <h3>{search.trim() ? 'No matching documents' : 'No documents yet'}</h3>
          <p>{search.trim() ? 'Try another search.' : 'Upload a PDF to create a private, searchable document.'}</p>
        </div>
      ) : (
        <div className="document-library-list">
          {documents.map(document => {
            const answer = answers[document.id];
            const isBusy = loadingId === document.id;
            const status = document.status || 'ready';
            const isProcessing = status === 'processing';
            const isFailed = status === 'failed';
            const statusMeta = getDocumentStatusMeta(status);
            const passageSummary = isProcessing
              ? 'Indexing passages…'
              : isFailed
                ? 'Indexing failed'
                : `${document.chunkCount} indexed passages`;

            return (
              <article className="document-card" key={document.id}>
                <header className="document-card-header">
                  <div className="document-card-title">
                    <FileText size={18} />
                    <div>
                      <div className="document-card-heading-row">
                        <h3 title={document.filename}>{document.filename}</h3>
                        <span className={`document-status-badge ${statusMeta.className}`}>
                          {isProcessing && <LoaderCircle className="document-spinner" size={12} />}
                          {status === 'ready' && <CheckCircle2 size={12} />}
                          {isFailed && <AlertCircle size={12} />}
                          {statusMeta.label}
                        </span>
                      </div>
                      <p>{document.pageCount} pages · {passageSummary} · {formatFileSize(document.fileSize)}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="document-delete-button"
                    onClick={() => deleteDocument(document)}
                    disabled={deletingId === document.id}
                    aria-label={`Delete ${document.filename}`}
                  >
                    {deletingId === document.id
                      ? <LoaderCircle className="document-spinner" size={16} />
                      : <Trash2 size={16} />}
                  </button>
                </header>

                {isFailed && (
                  <p className="document-card-error" role="alert">
                    {document.processingError || 'Processing failed for this PDF. Delete it and try uploading again.'}
                  </p>
                )}

                <form className="document-question-form" onSubmit={event => askQuestion(event, document)}>
                  <input
                    type="text"
                    value={questions[document.id] || ''}
                    onChange={event => setQuestions(previous => ({
                      ...previous,
                      [document.id]: event.target.value
                    }))}
                    maxLength={2000}
                    disabled={isProcessing}
                    placeholder={
                      isProcessing
                        ? 'Indexing document passages…'
                        : histories[document.id]?.length
                          ? 'Ask a follow-up question about this PDF…'
                          : 'Ask a question about this PDF…'
                    }
                    aria-label={`Ask a question about ${document.filename}`}
                  />
                  <button
                    type="submit"
                    disabled={isProcessing || isBusy || !(questions[document.id] || '').trim()}
                  >
                    {isBusy ? <LoaderCircle className="document-spinner" size={16} /> : 'Ask'}
                  </button>
                </form>

                {histories[document.id]?.length > 0 && (
                  <div className="document-followup-bar">
                    <span>Follow-up context active ({Math.floor(histories[document.id].length / 2)} turn{Math.floor(histories[document.id].length / 2) === 1 ? '' : 's'})</span>
                    <button
                      type="button"
                      className="document-followup-reset"
                      onClick={() => clearDocumentHistory(document.id)}
                    >
                      <RotateCcw size={12} /> Reset thread
                    </button>
                  </div>
                )}

                {answer && (
                  <div className={`document-answer ${answer.answered ? '' : 'is-unanswered'}`} role="status">
                    <div className="document-answer-header">
                      <p className="document-answer-label">
                        {answer.answered ? 'Answer from this document' : 'Not found in this document'}
                      </p>
                      <button
                        type="button"
                        className={`message-utility-button ${copiedDocId === document.id ? 'is-copied' : ''}`}
                        onClick={() => copyDocumentAnswer(document.id, answer.answer)}
                        aria-label={`Copy answer for ${document.filename}`}
                      >
                        {copiedDocId === document.id ? <Check size={13} /> : <Copy size={13} />}
                        <span>{copiedDocId === document.id ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                    <div className="document-answer-text">
                      <MarkdownContent text={answer.answer} />
                    </div>
                    {answer.sources?.length > 0 && (
                      <ul className="document-answer-sources" aria-label="Answer sources">
                        {answer.sources.map((source, index) => (
                          <li key={`${source.chunkIndex}-${index}`}>
                            <FileText size={13} />
                            {source.filename} · page {source.pageNumber}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
