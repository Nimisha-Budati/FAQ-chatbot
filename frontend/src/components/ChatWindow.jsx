import React, { useState, useRef, useEffect } from 'react';
import Message from './Message.jsx';
import SuggestedQuestions from './SuggestedQuestions.jsx';
import TypingIndicator from './TypingIndicator.jsx';
import { Download, Mic, Send, Square, Zap } from 'lucide-react';
import { useLocalStorage } from '../hooks/useLocalStorage.js';
import {
  DEFAULT_VOICE_LANGUAGE,
  isSupportedVoiceLanguage,
  VOICE_LANGUAGES,
  VOICE_LANGUAGE_STORAGE_KEY
} from '../services/voiceLanguages.js';
const COMMANDS = [
  { label: '/clear', desc: 'Clear all messages in this session window' },
  { label: '/summarize', desc: 'Generate a content-based summary of this chat' },
  { label: '/help', desc: 'Display local blueprint capabilities & active tags' }
];
export default function ChatWindow({
  chat,
  onSendMessage,
  onSummarize,
  onRegenerate,
  suggestions,
  isLoading,
  onFeedback,
  onClearChat,
  savedAnswerByMessageId = {},
  onToggleBookmark,
  savedAnswersLoading = false,
  bookmarkBusyMessageIds = [],
  isActive = true
}) {
  const [input, setInput] = useState('');
  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef(null);
  const recognitionStateRef = useRef('idle');
  const lastTranscriptRef = useRef('');
  const [voiceError, setVoiceError] = useState('');
  const [voiceLanguage, setVoiceLanguage] = useLocalStorage(
    VOICE_LANGUAGE_STORAGE_KEY,
    DEFAULT_VOICE_LANGUAGE,
    isSupportedVoiceLanguage
  );
  const [showCommands, setShowCommands] = useState(false);
  const [selectedCommandIndex, setSelectedCommandIndex] = useState(0);
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 160)}px`;
    }
  }, [input]);
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chat?.messages, isLoading]);
  useEffect(() => {
    return () => {
      const recognition = recognitionRef.current;
      if (recognition && recognitionStateRef.current !== 'idle') {
        recognition.onstart = null;
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        try {
          recognition.abort();
        } catch (error) {
          console.error('Could not stop speech recognition during cleanup:', error);
        }
      }
    };
  }, []);
  useEffect(() => {
    if (isActive || recognitionStateRef.current !== 'listening') return;
    recognitionStateRef.current = 'stopping';
    try {
      recognitionRef.current.stop();
    } catch (error) {
      recognitionStateRef.current = 'idle';
      setIsListening(false);
      console.error('Could not stop speech recognition after leaving chat:', error);
    }
  }, [isActive]);
  const handleInputChange = (e) => {
    const value = e.target.value;
    setInput(value);
    if (value.endsWith('/')) {
      setShowCommands(true);
      setSelectedCommandIndex(0);
    } else if (showCommands && !value.includes('/')) {
      setShowCommands(false);
    }
  };
  const executeCommand = (cmdLabel) => {
    setShowCommands(false);
    setInput('');
    if (cmdLabel === '/clear') {
      if (window.confirm("Clear all conversation visibility context in this local tab thread?")) {
        if (onClearChat && chat) {
          onClearChat(chat.id);
        } else {
          alert("Clear handler triggered! Make sure to pass onClearChat from App.jsx.");
        }
      }
    } 
    else if (cmdLabel === '/summarize') {
      if (!chat.messages || chat.messages.length === 0) {
        alert("Nothing to summarize yet! Send a few messages first.");
        return;
      }
      if (onSummarize) onSummarize();
    } 
    else if (cmdLabel === '/help') {
      onSendMessage(`[SYSTEM MACRO /HELP]\n\n### System Capabilities\n\n| Capability | Scope | Trigger |\n|---|---|---|\n| **FAQ RAG Chat** | Gemini Embeddings + Gemini Flash answers | Chat input |\n| **PDF Document Q&A** | Private PDF upload, citations & follow-ups | Sidebar → Documents |\n| **Quick Actions Menu** | Slash commands (\`/clear\`, \`/summarize\`, \`/help\`) | Type \`/\` in input |\n\n* **Conversation Memory:** Recent thread context is preserved automatically.`);
    }
  };
  const toggleVoiceInput = (e) => {
    e.preventDefault();
    const currentState = recognitionStateRef.current;
    if (currentState === 'starting' || currentState === 'stopping') return;
    if (currentState === 'listening') {
      recognitionStateRef.current = 'stopping';
      try {
        recognitionRef.current.stop();
      } catch (error) {
        recognitionStateRef.current = 'idle';
        setIsListening(false);
        console.error('Could not stop speech recognition:', error);
        setVoiceError('Voice recognition could not stop cleanly. Try starting it again.');
      }
      return;
    }
    if (!recognitionRef.current) {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;     
      if (!SpeechRecognition) {
        alert("Speech recognition is not supported in this browser. Please use Google Chrome or Microsoft Edge!");
        return;
      }
      const rec = new SpeechRecognition();
      rec.continuous = false;
      rec.interimResults = false;
      rec.onstart = () => {
        recognitionStateRef.current = 'listening';
        lastTranscriptRef.current = '';
        setVoiceError('');
        setIsListening(true);
      };
      rec.onresult = (event) => {
        let transcript = '';
        for (let index = event.resultIndex; index < event.results.length; index += 1) {
          if (event.results[index].isFinal) {
            transcript += event.results[index][0].transcript;
          }
        }
        const normalizedTranscript = transcript.trim().toLowerCase();
        if (!normalizedTranscript || normalizedTranscript === lastTranscriptRef.current) return;
        lastTranscriptRef.current = normalizedTranscript;
        setInput(prev => {
          const currentInput = prev.trim();
          if (currentInput.toLowerCase().endsWith(normalizedTranscript)) return prev;
          return currentInput ? `${currentInput} ${transcript.trim()}` : transcript.trim();
        });
      };
      rec.onerror = (err) => {
        console.error("Speech API error encountered:", err.error);
        recognitionStateRef.current = 'stopping';
        setIsListening(false);
        if (err.error === 'not-allowed') {
          setVoiceError('Microphone access is blocked. Allow microphone access in your browser settings and try again.');
          alert("Microphone access blocked. Click the lock/mic icon in your browser address bar to switch permissions to 'Allow'!");
        } else if (err.error === 'language-not-supported') {
          setVoiceError('The browser or speech service does not support the selected voice language.');
        } else if (err.error === 'service-not-allowed') {
          setVoiceError('The browser speech recognition service is not allowed. Check your browser permissions and try again.');
        } else if (err.error === 'audio-capture') {
          setVoiceError('No microphone is available. Connect or enable a microphone and try again.');
        } else {
          setVoiceError('Voice recognition could not complete. Check your microphone and connection, then try again.');
        }
      };
      rec.onend = () => {
        recognitionStateRef.current = 'idle';
        setIsListening(false);
      };
      recognitionRef.current = rec;
    }
    try {
      recognitionRef.current.lang = voiceLanguage;
      recognitionStateRef.current = 'starting';
      setVoiceError('');
      recognitionRef.current.start();
    } catch (error) {
      recognitionStateRef.current = 'idle';
      setIsListening(false);
      console.error('Could not start speech recognition:', error);
      setVoiceError('Voice recognition could not start. Wait a moment and try again.');
    }
  };
  const handleSubmit = (e) => {
    e?.preventDefault();
    if (!input.trim() || isLoading) return;
    onSendMessage(input.trim());
    setInput('');
  };
  const handleKeyDown = (e) => {
    if (showCommands) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedCommandIndex(prev => (prev + 1) % COMMANDS.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedCommandIndex(prev => (prev - 1 + COMMANDS.length) % COMMANDS.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        executeCommand(COMMANDS[selectedCommandIndex].label);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowCommands(false);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };
  const handleExportChat = () => {
    if (!chat || !chat.messages || chat.messages.length === 0) {
      alert("There are no messages in this discussion to export yet!");
      return;
    }
    const fileContent = chat.messages.map(msg => {
      const label = msg.sender === 'user' ? '>> USER' : '== AI_ENGINE';
      const timestamp = msg.timestamp ? new Date(msg.timestamp).toLocaleString() : '';
      let textLine = `[${timestamp}] ${label}:\n${msg.text}\n`;
      if (msg.sender === 'bot' && msg.confidence) {
        textLine += `(Confidence Score: ${msg.confidence}%)\n`;
      }
      return textLine + `\n${'-'.repeat(40)}\n\n`;
    }).join('');
    const blob = new Blob([`--- DISCUSSION LOG: ${chat.title} ---\n\n` + fileContent], { type: 'text/plain;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${chat.title.toLowerCase().replace(/\s+/g, '_')}_history.txt`;    
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };
  if (!chat) {
    return (
      <div className="chat-window-fallback">
        <h2>Welcome to the AI Semantic FAQ System</h2>
        <p>Please initiate a new discussion or choose an item from the history panel.</p>
      </div>
    );
  }
  return (
    <div className="chat-window-container" style={{ display: 'flex', flexDirection: 'column', height: '100%', position: 'relative', flex: 1, minWidth: 0 }}>   
      {/* 📱 MOBILE MEDIA OVERRIDES */}
      <style>{`
        @media (max-width: 768px) {
          .chat-window-header {
            padding: 0.5rem 0.75rem !important;
          }
          .chat-header-title-text {
            font-size: 0.85rem !important;
            max-width: 180px;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
          }
          .messages-viewport {
            padding: 0.75rem !important;
          }
          .welcome-heading {
            font-size: 1.5rem !important;
            margin-top: 4vh !important;
          }
          .welcome-subtext {
            font-size: 0.85rem !important;
            padding: 0 1rem;
          }
          .slash-commands-popup {
            left: 0.5rem !important;
            right: 0.5rem !important;
            bottom: calc(100% - 2px) !important;
          }
          .chat-textarea-input {
            padding: 10px 120px 10px 12px !important;
            font-size: 0.9rem !important;
          }
          .form-disclaimer-text {
            font-size: 0.65rem !important;
            margin-top: 4px !important;
          }
        }
      `}</style>
      {/* WINDOW HEADER ELEMENT */}
      <div className="chat-window-header" style={{
        padding: '0.75rem 1.5rem',
        background: 'rgba(0, 0, 0, 0.15)',
        borderBottom: '1px solid var(--border-color, rgba(255, 255, 255, 0.08))',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        boxSizing: 'border-box'
      }}>
        <span className="chat-header-title-text" style={{ fontWeight: '600', fontSize: '0.95rem', color: 'var(--text-main, #fff)' }}>
          {chat.title}
        </span>
       
        {chat.messages.length > 0 && (
          <button 
            onClick={handleExportChat}
            style={{
              display: 'flex', alignItems: 'center', gap: '6px', background: 'rgba(255, 255, 255, 0.06)',
              border: '1px solid rgba(255, 255, 255, 0.1)', borderRadius: '6px', color: '#fff',
              padding: '0.35rem 0.75rem', fontSize: '0.8rem', cursor: 'pointer', transition: 'background 0.2s'
            }}
            onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(255, 255, 255, 0.12)'}
            onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(255, 255, 255, 0.06)'}
          >
            <Download size={14} /> Export
          </button>
        )}
      </div>
      <div className="messages-viewport" style={{ flex: 1, overflowY: 'auto', padding: '1.5rem' }}>
        {chat.messages.length === 0 ? (
          <div className="welcome-prompt-area" style={{ textAlign: 'center' }}>
            <h1 className="welcome-heading" style={{ color: '#fff', marginTop: '10vh' }}>How can I assist you today?</h1>
            <p className="welcome-subtext" style={{ color: '#aaa', marginBottom: '2rem' }}>Ask me anything about our software engineering documentation or system configurations.</p>
            <SuggestedQuestions 
              prompts={suggestions} 
              onPromptSelect={(question) => onSendMessage(question)} 
              required
            />
          </div>
        ) : (
          <div className="messages-list" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {chat.messages.map((msg) => (
              <Message
                key={msg.id}
                message={msg}
                onFeedback={onFeedback}
                onRegenerate={onRegenerate}
                isGenerating={isLoading}
                savedAnswer={savedAnswerByMessageId[msg.id]}
                onToggleBookmark={onToggleBookmark}
                bookmarkBusy={savedAnswersLoading || bookmarkBusyMessageIds.includes(msg.id)}
              />
            ))}
            {isLoading && <TypingIndicator />}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>
      {/* STICKY FOOTER ACTION BOX */}
      <div className="chat-input-sticky-footer" style={{ position: 'relative', padding: '0.75rem 1rem', background: 'transparent' }}>       
        {/* FLOATING COMMAND DROPDOWN CONTAINER */}
        {showCommands && (
          <div className="slash-commands-popup" style={{
            position: 'absolute', bottom: 'calc(100% - 5px)', left: '1rem', right: '1rem',
            background: '#16161a', border: '1px solid #343541', borderRadius: '8px',
            boxShadow: '0 -4px 12px rgba(0,0,0,0.3)', padding: '0.5rem 0', zIndex: '9999',
            display: 'flex', flexDirection: 'column'
          }}>
            <div style={{ padding: '0.25rem 1rem', fontSize: '0.75rem', color: '#666', textTransform: 'uppercase', fontWeight: 'bold', borderBottom: '1px solid #222', marginBottom: '4px' }}>
              <Zap size={14} /> Quick System Actions
            </div>
            {COMMANDS.map((cmd, idx) => {
              const isSelected = idx === selectedCommandIndex;
              return (
                <div 
                  key={cmd.label}
                  onClick={() => executeCommand(cmd.label)}
                  onMouseEnter={() => setSelectedCommandIndex(idx)}
                  style={{
                    display: 'flex', justifyContent: 'space-between', padding: '0.6rem 1rem',
                    background: isSelected ? '#4f46e5' : 'transparent', cursor: 'pointer',
                    color: isSelected ? '#fff' : '#ddd', fontSize: '0.85rem', transition: 'background 0.1s'
                  }}
                >
                  <strong style={{ color: isSelected ? '#fff' : '#818cf8' }}>{cmd.label}</strong>
                  <span style={{ fontSize: '0.8rem', color: isSelected ? '#ddd' : '#aaa', marginLeft: '8px', textAlign: 'right' }}>{cmd.desc}</span>
                </div>
              );
            })}
          </div>
        )}
        <div className="voice-language-controls">
          <label htmlFor="voice-language-select">Voice input language</label>
          <select
            id="voice-language-select"
            className="voice-language-select"
            value={voiceLanguage}
            onChange={(event) => {
              setVoiceLanguage(event.target.value);
              setVoiceError('');
            }}
            aria-describedby="voice-language-status"
          >
            {VOICE_LANGUAGES.map(language => (
              <option key={language.tag} value={language.tag}>{language.label}</option>
            ))}
          </select>
        </div>
        <div id="voice-language-status" className="voice-language-status" role="status" aria-live="polite">
          {voiceError || (isListening ? 'Language changes apply the next time you start voice input.' : '')}
        </div>
        <form onSubmit={handleSubmit} className="input-form-wrapper" style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
          <textarea
            ref={textareaRef}
            className={`chat-textarea-input ${isListening ? 'input-listening-glow' : ''}`}
            rows="1"
            value={input}
            onChange={handleInputChange}
            onKeyDown={handleKeyDown}
            placeholder={isListening ? "Listening closely... Speak now." : "Type / for actions or ask..."}
            disabled={isLoading}
            style={{
              width: '100%',
              background: '#1c1c22',
              border: '1px solid #2a2a35',
              borderRadius: '12px',
              padding: '14px 105px 14px 16px',
              color: '#fff',
              outline: 'none',
              fontSize: '0.95rem',
              resize: 'none',
              boxSizing: 'border-box',
              paddingRight: '120px'
            }}
          />
          <div className="input-actions-cluster" style={{ position: 'absolute', right: '8px', display: 'flex', alignItems: 'center', gap: '6px', zIndex: '10', background: '#1c1c22', borderRadius: '8px', padding: '2px 0 2px 4px' }}>
            <button 
              type="button"
              className={`voice-mic-btn-premium ${isListening ? 'mic-pulse-active' : ''}`}
              onClick={toggleVoiceInput}
              title={isListening ? "Stop listening" : "Type with your voice"}
              disabled={isLoading}
              style={{
                background: isListening ? '#ef4444' : 'transparent',
                border: 'none',
                color: isListening ? '#fff' : '#a0a0a0',
                padding: '6px',
                borderRadius: '50%',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              {isListening ? (
                <Square size={11} fill="currentColor" />
              ) : (
                <Mic size={19} />
              )}
            </button>
            <button 
              type="submit" 
              className="send-action-btn" 
              disabled={!input.trim() || isLoading}
              style={{
                background: '#4f46e5',
                color: '#fff',
                border: 'none',
                borderRadius: '8px',
                padding: '6px 12px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                opacity: (!input.trim() || isLoading) ? 0.4 : 1
              }}
            >
              <Send size={16} />
            </button>
          </div>
        </form>
        <div className="form-disclaimer-text" style={{ fontSize: '0.7rem', color: '#555', textAlign: 'center', marginTop: '6px' }}>
          AI responses powered by Gemini Embeddings &amp; Gemini Flash RAG
        </div>
      </div>
    </div>
  );
}