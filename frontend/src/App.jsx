import React, { useState, useEffect, useRef } from 'react';
import Sidebar from './components/Sidebar.jsx';
import ChatWindow from './components/ChatWindow.jsx';
import ThemeToggle from './components/ThemeToggle.jsx';
import Auth from './components/Auth.jsx';
import AdminDashboard from './components/AdminDashboard.jsx';
import AnalyticsDashboard from './components/AnalyticsDashboard.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import SavedAnswers from './components/SavedAnswers.jsx';
import DocumentLibrary from './components/DocumentLibrary.jsx';
import { useLocalStorage } from './hooks/useLocalStorage.js';
import { api } from './services/api.js';
import { BarChart3, Bot, PanelLeft, X } from 'lucide-react';
export default function App() {
  const [token, setToken] = useLocalStorage('ai_faq_token', null);
  const [user, setUser] = useLocalStorage('ai_faq_user', null);
  const [chats, setChats] = useLocalStorage('ai_faq_chats', []);
  const [activeChatId, setActiveChatId] = useLocalStorage('ai_faq_active_id', null);
  const [theme, setTheme] = useLocalStorage('ai_faq_theme', 'dark');
  const [suggestions, setSuggestions] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => (
    typeof window === 'undefined' || window.innerWidth > 768
  ));
  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [isAnalyticsOpen, setIsAnalyticsOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [activeView, setActiveView] = useState('chat');
  const [savedAnswerByMessageId, setSavedAnswerByMessageId] = useState({});
  const [savedAnswerCount, setSavedAnswerCount] = useState(0);
  const [bookmarkBusyMessageIds, setBookmarkBusyMessageIds] = useState([]);
  const [isSavedAnswersLoading, setIsSavedAnswersLoading] = useState(false);
  const savedAnswerRequestsRef = useRef(new Set());
  const summarizeInFlightRef = useRef(false);
  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 768px)');
    const handleViewportChange = (event) => setIsSidebarOpen(!event.matches);
    mediaQuery.addEventListener('change', handleViewportChange);
    return () => mediaQuery.removeEventListener('change', handleViewportChange);
  }, []);
  useEffect(() => {
    const openSettings = () => setIsSettingsOpen(true);
    window.addEventListener('open-ai-settings', openSettings);
    return () => window.removeEventListener('open-ai-settings', openSettings);
  }, []);
  useEffect(() => {
    if (!token) return;
    api.getSuggestions()
      .then(data => { if (data?.authError) return handleLogout(); setSuggestions(data || []); })
      .catch(err => console.error('Error fetching dynamic prompts:', err));
  }, [token]);
  useEffect(() => {
    if (!token || !user) return;
    const currentUserId = user?.id || user?.userId;
    const localChatsForUser = chats.filter(chat =>
      chat.userId === currentUserId && !chat.migrationKey
    );
    let cancelled = false;
    const synchronizeChats = async () => {
      try {
        if (localChatsForUser.length > 0) {
          const migration = await api.migrateConversations(localChatsForUser);
          if (migration?.authError) {
            handleLogout();
            return;
          }
        }
        const conversationList = await api.listConversations();
        if (conversationList?.authError) {
          handleLogout();
          return;
        }
        const detailed = await Promise.all(conversationList.map(async conversation => {
          const full = await api.getConversation(conversation.id);
          if (full?.authError) return null;
          return {
            id: full.id,
            userId: currentUserId,
            title: full.title,
            isPinned: full.isPinned,
            migrationKey: full.migrationKey,
            createdAt: full.createdAt,
            updatedAt: full.updatedAt,
            messages: (full.messages || []).map(message => ({
              id: message.id,
              sender: message.sender === 'bot' ? 'bot' : 'user',
              text: message.text,
              timestamp: message.timestamp,
              confidence: message.confidence,
              category: message.category,
              feedbackStatus: message.feedbackStatus,
              userQuery: message.userQuery,
              sources: Array.isArray(message.sources) ? message.sources : [],
              model: message.model || null
            }))
          };
        }));
        if (cancelled) return;
        const synchronizedChats = detailed.filter(Boolean);
        setChats(synchronizedChats);
        setActiveChatId(previous => synchronizedChats.some(chat => chat.id === previous)
          ? previous
          : (synchronizedChats[0]?.id || null));
      } catch (error) {
        console.error('Could not synchronize server conversations:', error);
      }
    };
    synchronizeChats();
    return () => { cancelled = true; };
  }, [token]);
  useEffect(() => {
    document.body.className = theme === 'dark' ? 'dark-theme' : 'light-theme';
  }, [theme]);
  const handleAuthSuccess = (newToken, newUser) => { setToken(newToken); setUser(newUser); };
  const handleLogout = () => {
    api.logout().catch(() => {});
    setToken(null);
    setUser(null);
    setActiveChatId(null);
    setSavedAnswerByMessageId({});
    setSavedAnswerCount(0);
    setActiveView('chat');
  };
  useEffect(() => {
    if (!token) {
      setSavedAnswerByMessageId({});
      setSavedAnswerCount(0);
      return;
    }
    let cancelled = false;
    setIsSavedAnswersLoading(true);
    api.listSavedAnswers()
      .then(result => {
        if (cancelled) return;
        if (result?.authError) {
          handleLogout();
          return;
        }
        setSavedAnswerByMessageId(Object.fromEntries(
          result
            .filter(answer => answer.messageId)
            .map(answer => [answer.messageId, answer])
        ));
        setSavedAnswerCount(result.length);
      })
      .catch(error => console.error('Could not load saved answers:', error))
      .finally(() => {
        if (!cancelled) setIsSavedAnswersLoading(false);
      });
    return () => { cancelled = true; };
  }, [token]);
  const handleToggleBookmark = async (message, savedAnswer) => {
    if (savedAnswerRequestsRef.current.has(message.id)) return { ignored: true };
    savedAnswerRequestsRef.current.add(message.id);
    setBookmarkBusyMessageIds(previous => [...previous, message.id]);
    try {
      const result = savedAnswer
        ? await api.removeSavedAnswer(savedAnswer.id)
        : await api.saveAnswer(message.id);
      if (result?.authError) {
        handleLogout();
        return;
      }
      if (savedAnswer) {
        setSavedAnswerByMessageId(previous => {
          const next = { ...previous };
          delete next[message.id];
          return next;
        });
        setSavedAnswerCount(previous => Math.max(0, previous - 1));
      } else {
        setSavedAnswerByMessageId(previous => ({
          ...previous,
          [message.id]: result.answer
        }));
        if (!result.alreadySaved) setSavedAnswerCount(previous => previous + 1);
      }
    } catch (error) {
      console.error('Could not update saved answer:', error);
      throw error;
    } finally {
      savedAnswerRequestsRef.current.delete(message.id);
      setBookmarkBusyMessageIds(previous => previous.filter(id => id !== message.id));
    }
  };
  const handleRemoveSavedAnswer = async savedAnswerId => {
    const result = await api.removeSavedAnswer(savedAnswerId);
    if (result?.authError) {
      handleLogout();
      return result;
    }
    setSavedAnswerByMessageId(previous => {
      const next = { ...previous };
      for (const [messageId, answer] of Object.entries(next)) {
        if (answer.id === savedAnswerId) delete next[messageId];
      }
      return next;
    });
    setSavedAnswerCount(previous => Math.max(0, previous - 1));
    return result;
  };
  const handleSavedAnswersLoaded = (answers, completeList) => {
    if (completeList) setSavedAnswerCount(answers.length);
    setSavedAnswerByMessageId(previous => {
      const next = { ...previous };
      if (completeList) {
        for (const [messageId, answer] of Object.entries(next)) {
          if (!answers.some(saved => saved.id === answer.id)) delete next[messageId];
        }
      }
      for (const answer of answers) {
        if (answer.messageId) next[answer.messageId] = answer;
      }
      return next;
    });
  };
  const handleNewChat = async () => {
    const currentUserId = user?.id || user?.userId;
    try {
      const created = await api.createConversation(`New Discussion ${chats.filter(c => c.userId === currentUserId).length + 1}`);
      if (created?.authError) {
        handleLogout();
        return;
      }
      const newChat = {
        id: created.id,
        userId: currentUserId,
        title: created.title,
        messages: [],
        isPinned: created.isPinned,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt
      };
      setChats([newChat, ...chats]);
      setActiveChatId(created.id);
      setActiveView('chat');
    } catch (error) {
      console.error('Could not create server conversation:', error);
    }
    setIsSidebarOpen(false);
  };
  const currentUserId = user?.id || user?.userId;
  const userFilteredChats = chats.filter(c => c.userId === currentUserId);
  const activeChat = userFilteredChats.find(c => c.id === activeChatId);
  const handleClearAllUserChats = async () => {
    const userChats = chats.filter(c => c.userId === currentUserId);
    await Promise.all(userChats.map(chat => api.deleteConversation(chat.id).catch(err => {
      console.error('Could not delete server conversation:', err);
    })));
    setChats(prev => prev.filter(c => c.userId !== currentUserId));
    setActiveChatId(null);
  };
  const handleClearChat = async (chatId) => {
    try {
      await api.clearConversation(chatId);
    } catch (error) {
      console.error('Could not clear server conversation:', error);
    }
    setChats(prev => prev.map(chat => chat.id === chatId
      ? { ...chat, messages: [], updatedAt: new Date().toISOString() }
      : chat
    ));
  };
  const handleSummarize = async () => {
    if (!activeChatId || summarizeInFlightRef.current) return;
    summarizeInFlightRef.current = true;
    setIsLoading(true);
    try {
      const idempotencyKey = `summary_${activeChatId}_${Date.now()}`;
      const response = await api.summarizeConversation(activeChatId, idempotencyKey);
      if (response?.authError) {
        handleLogout();
        return;
      }
      const summaryMessage = {
        id: response.messageId || `summary_${Date.now()}`,
        sender: 'bot',
        text: response.summary,
        timestamp: new Date().toISOString(),
        category: 'Summary',
        confidence: undefined,
        userQuery: 'Summarize this conversation'
      };
      setChats(prev => prev.map(chat => chat.id === activeChatId
        ? {
            ...chat,
            messages: response.idempotent
              ? chat.messages.some(message => message.id === summaryMessage.id)
                ? chat.messages
                : [...chat.messages, summaryMessage]
              : [...chat.messages, summaryMessage],
            updatedAt: new Date().toISOString()
          }
        : chat
      ));
    } catch (error) {
      console.error('Could not summarize conversation:', error);
      const errorMessage = {
        id: `summary_error_${Date.now()}`,
        sender: 'bot',
        text: error.message || 'Could not summarize this conversation.',
        timestamp: new Date().toISOString(),
        category: 'System',
        confidence: 0,
        userQuery: 'Summarize this conversation'
      };
      setChats(prev => prev.map(chat => chat.id === activeChatId
        ? { ...chat, messages: [...chat.messages, errorMessage], updatedAt: new Date().toISOString() }
        : chat
      ));
    } finally {
      summarizeInFlightRef.current = false;
      setIsLoading(false);
    }
  };
  const handleSendMessage = async (text, currentLanguageCode = 'en-US') => {
    if (!activeChatId) return;
    const idempotencyKey = `msg_${Date.now()}_u`;
    const userMessage = { id: idempotencyKey, sender: 'user', text, timestamp: new Date().toISOString() };
    setChats(prev => prev.map(c => c.id === activeChatId ? { ...c, messages: [...c.messages, userMessage], updatedAt: new Date().toISOString() } : c));
    if (text.startsWith('[SYSTEM MACRO')) {
      let mockBotReply = { id: `msg_${Date.now()}_b`, sender: 'bot', timestamp: new Date().toISOString(), category: 'System', confidence: 100, userQuery: 'System Command' };
      if (text.includes('/HELP')) {
        mockBotReply.text = `### 🛠️ System Capabilities\n\n| Capability | Scope | Trigger |\n|---|---|---|\n| **FAQ RAG Chat** | Gemini Embeddings + Gemini Flash grounded answers | Chat input |\n| **PDF Document Q&A** | Private PDF upload, page citations & follow-ups | Sidebar → Documents |\n| **Quick Actions Menu** | Slash commands (\`/clear\`, \`/summarize\`, \`/help\`) | Type \`/\` in input |\n\n* **Conversation Memory:** Recent thread context is preserved automatically.`;
      }
      setTimeout(() => {
        setChats(prev => prev.map(c => c.id === activeChatId ? { ...c, messages: [...c.messages, mockBotReply], updatedAt: new Date().toISOString() } : c));
      }, 300);
      return;
    }
    setIsLoading(true);
    try {
      const responseData = await api.sendQuery(text, currentLanguageCode, activeChatId, idempotencyKey);
      if (responseData?.authError) { handleLogout(); return; }
      const botMessage = {
        id: responseData.assistantMessageId || `msg_${Date.now()}_b`,
        sender: 'bot',
        text: responseData.answer || responseData.text || "No response provided.",
        category: responseData.category || "General",
        confidence: responseData.confidence ?? responseData.matchScore,
        sources: Array.isArray(responseData.sources) ? responseData.sources : [],
        model: responseData.model || null,
        timestamp: responseData.timestamp || new Date().toISOString(),
        userQuery: text
      };
      if (responseData.matched === false) {
        window.dispatchEvent(new CustomEvent('unanswered-recorded'));
      }
      setChats(prev => prev.map(c => c.id === activeChatId ? {
        ...c,
        messages: [
          ...c.messages.map(message => message.id === idempotencyKey
            ? { ...message, id: responseData.userMessageId || message.id }
            : message),
          botMessage
        ],
        updatedAt: new Date().toISOString()
      } : c));
    } catch (err) {
      console.error('Failed parsing AI reply streams:', err);
      const errorMessage = {
        id: `msg_${Date.now()}_error`,
        sender: 'bot',
        text: err.message || 'I could not reach the local chatbot service. Please check that the backend is running and try again.',
        category: 'System',
        confidence: 0,
        timestamp: new Date().toISOString(),
        userQuery: text
      };
      setChats(prev => prev.map(c => c.id === activeChatId
        ? { ...c, messages: [...c.messages, errorMessage], updatedAt: new Date().toISOString() }
        : c
      ));
    }
    finally { setIsLoading(false); }
  };
  const handleRegenerate = async (targetMessage) => {
    if (!activeChatId || isLoading || !targetMessage?.id) return;
    setIsLoading(true);
    try {
      const regenerated = await api.regenerateResponse(activeChatId, targetMessage.id);
      if (regenerated?.authError) {
        handleLogout();
        return;
      }
      setChats(prev => prev.map(c => c.id !== activeChatId ? c : {
        ...c,
        messages: c.messages.map(m => m.id === targetMessage.id
          ? {
              ...m,
              text: regenerated.answer,
              confidence: regenerated.confidence ?? m.confidence,
              category: regenerated.category || m.category,
              sources: Array.isArray(regenerated.sources) ? regenerated.sources : [],
              model: regenerated.model || m.model,
              feedbackStatus: null
            }
          : m),
        updatedAt: new Date().toISOString()
      }));
    } catch (err) {
      console.error('Could not regenerate response:', err);
    } finally {
      setIsLoading(false);
    }
  };
  const handleFeedback = async (messageId, query, answer, feedbackType) => {
    setChats(prevChats => prevChats.map(c => {
      if (c.id !== activeChatId) return c;
      return {
        ...c,
        messages: c.messages.map(m =>
          m.id === messageId ? { ...m, feedbackStatus: feedbackType } : m
        )
      };
    }));
    try {
      let realQuery = query;
      if (!realQuery && activeChat) {
        const userMessages = activeChat.messages.filter(m => m.sender === 'user');
        if (userMessages.length > 0) {
          realQuery = userMessages[userMessages.length - 1].text;
        }
      }
      const safeQuery = realQuery || "User Chat Query Inquiry";
      const feedbackResult = await api.submitFeedback(messageId, safeQuery, answer, feedbackType);
      if (feedbackResult?.authError) {
        handleLogout();
        return;
      }
      window.dispatchEvent(new CustomEvent('feedback-recorded'));
    } catch (err) {
      console.error("Could not send feedback payloads:", err);
    }
  };
  const handleDeleteChat = async (id) => {
    try {
      await api.deleteConversation(id);
    } catch (error) {
      console.error('Could not delete server conversation:', error);
    }
    const remaining = chats.filter(c => c.id !== id);
    setChats(remaining);
    if (activeChatId === id) {
      const nextUserChat = remaining.filter(c => c.userId === currentUserId);
      setActiveChatId(nextUserChat.length > 0 ? nextUserChat[0].id : null);
    }
  };
  const handleRenameChat = async (id, newTitle) => {
    setChats(chats.map(c => c.id === id ? { ...c, title: newTitle, updatedAt: new Date().toISOString() } : c));
    try {
      await api.renameConversation(id, newTitle);
    } catch (error) {
      console.error('Could not rename server conversation:', error);
    }
  };
  const handleTogglePin = async (id) => {
    const current = chats.find(c => c.id === id);
    const nextPinned = !(current?.isPinned);
    setChats(chats.map(c => c.id === id ? { ...c, isPinned: nextPinned, updatedAt: new Date().toISOString() } : c));
    try {
      await api.pinConversation(id, nextPinned);
    } catch (error) {
      console.error('Could not pin server conversation:', error);
    }
  };
  if (!token) return <Auth onAuthSuccess={handleAuthSuccess} />;
  return (
    <div className="app-layout-root" style={{ display: 'flex', width: '100vw', height: '100vh', minHeight: '100dvh', overflow: 'hidden' }}>
      {/* 📱 GLOBAL ROOT CSS MEDIA TWEAKS */}
      <style>{`
        @media (max-width: 768px) {
          .app-layout-root {
            flex-direction: column !important;
          }
          .app-main-header {
            padding: 0px 0.75rem !important;
            height: 56px !important;
          }
          .brand-text-wrapper h1 {
            font-size: 0.95rem !important;
          }
          .user-session-badge {
            display: block !important;
            max-width: 112px;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            font-size: 0.65rem !important;
          }
          .header-actions-panel {
            gap: 4px !important;
          }
          .nav-action-btn {
            padding: 6px 8px !important;
            font-size: 0.75rem !important;
          }
          .main-content-pane {
            height: calc(100dvh - 56px) !important;
            width: 100% !important;
          }
        }
      `}</style>
      <Sidebar
        chats={userFilteredChats}
        activeChatId={activeChatId}
        onSelectChat={(id) => { setActiveChatId(id); setActiveView('chat'); setIsSidebarOpen(false);}}
        onNewChat={handleNewChat}
        onDeleteChat={handleDeleteChat}
        onRenameChat={handleRenameChat}
        onTogglePin={handleTogglePin}
        activeView={activeView}
        onSelectView={view => {
          setActiveView(view);
          if (window.innerWidth <= 768) setIsSidebarOpen(false);
        }}
        savedAnswerCount={savedAnswerCount}
        isSidebarOpen={isSidebarOpen}
        toggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
      />
      <main className="main-content-pane" style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%', minWidth: 0, background: '#1e1e24' }}>
        <header className="app-main-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 1.5rem', height: '64px', background: '#171717', borderBottom: '1px solid #2a2a35', boxSizing: 'border-box' }}>
          <div className="header-brand-section" style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
            {/* 📱 MOBILE HAMBURGER TOGGLE BUTTON */}
            <button
              className="mobile-hamburger-btn"
              onClick={() => setIsSidebarOpen(!isSidebarOpen)}
              aria-label="Open conversation sidebar"
              style={{
                display: 'none',
                background: 'transparent',
                border: 'none',
                color: '#fff',
                fontSize: '1.4rem',
                cursor: 'pointer',
                padding: '0 4px',
                marginRight: '2px'
              }}
            >
              <PanelLeft size={20} />
              <style>{`@media (max-width: 768px) { .mobile-hamburger-btn { display: block !important; } }`}</style>
            </button>
            <div className="brand-logo-glow" style={{ fontSize: '1.2rem' }}><Bot size={20} strokeWidth={1.8} /></div>
            <div className="brand-text-wrapper" style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
              <h1 style={{ margin: 0, fontSize: '1.1rem', fontWeight: '600', color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>AI FAQ Engine</h1>
              <span className="user-session-badge" style={{ fontSize: '0.75rem', color: '#888' }}>Active Session: <strong>{user?.name || 'User'}</strong></span>
            </div>
          </div>
          <div className="header-actions-panel" style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
            {user?.role === 'admin' ? (
              <button className="nav-action-btn" onClick={() => setIsAdminOpen(true)} style={{ background: '#202123', border: '1px solid #3a3a45', color: '#fff', padding: '8px 12px', borderRadius: '6px', fontSize: '0.8rem', cursor: 'pointer', fontWeight: '500', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '6px' }}><BarChart3 size={15} /> Admin Console</button>
            ) : (
              <button className="nav-action-btn" onClick={() => setIsAnalyticsOpen(true)} style={{ background: '#202123', border: '1px solid #3a3a45', color: '#fff', padding: '8px 12px', borderRadius: '6px', fontSize: '0.8rem', cursor: 'pointer', fontWeight: '500', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '6px' }}><BarChart3 size={15} /> My Insights</button>
            )}
            <button className="nav-action-btn" onClick={handleLogout} style={{ background: 'transparent', border: 'none', color: '#a0a0a0', padding: '8px 6px', borderRadius: '6px', fontSize: '0.8rem', cursor: 'pointer' }}>Logout</button>
            <ThemeToggle theme={theme} toggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')} />
          </div>
        </header>
        <div style={{
          display: activeView === 'chat' ? 'flex' : 'none',
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          flexDirection: 'column'
        }}>
          <ChatWindow
            chat={activeChat}
            onSendMessage={handleSendMessage}
            onSummarize={handleSummarize}
            onRegenerate={handleRegenerate}
            suggestions={suggestions}
            isLoading={isLoading}
            onFeedback={handleFeedback}
            onClearChat={handleClearChat}
            savedAnswerByMessageId={savedAnswerByMessageId}
            onToggleBookmark={handleToggleBookmark}
            savedAnswersLoading={isSavedAnswersLoading}
            bookmarkBusyMessageIds={bookmarkBusyMessageIds}
            isActive={activeView === 'chat'}
          />
        </div>
        {activeView === 'saved' && (
          <SavedAnswers
            onOpenConversation={conversationId => {
              setActiveChatId(conversationId);
              setActiveView('chat');
            }}
            onAuthError={handleLogout}
            onAnswersLoaded={handleSavedAnswersLoaded}
            onRemove={handleRemoveSavedAnswer}
          />
        )}
        {activeView === 'documents' && (
          <DocumentLibrary onAuthError={handleLogout} />
        )}
      </main>
      {isAdminOpen && <AdminDashboard chats={chats} onClose={() => setIsAdminOpen(false)} />}
      {isAnalyticsOpen && (
        <div className="admin-overlay">
          <div className="admin-modal" style={{ maxWidth: '1000px' }}>
            <header className="admin-header">
              <h2>My Insights</h2>
              <button className="admin-close-btn" onClick={() => setIsAnalyticsOpen(false)} aria-label="Close insights"><X size={17} /></button>
            </header>
            <AnalyticsDashboard chats={userFilteredChats} />
          </div>
        </div>
      )}
      {isSettingsOpen && (
        <SettingsModal
          user={user}
          theme={theme}
          allChats={chats}
          onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          onClearChats={handleClearAllUserChats}
          onClose={() => setIsSettingsOpen(false)}
        />
      )}
    </div>
  );
}