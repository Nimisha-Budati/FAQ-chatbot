import React, { useState } from 'react';
import { Bookmark, ChevronLeft, ChevronRight, Edit3, FileText, MessageCircle, Pin, PinOff, Plus, Search, Save, Settings, Trash2, X } from 'lucide-react';
export default function Sidebar({
  chats = [],
  activeChatId,
  onSelectChat,
  onNewChat,
  onDeleteChat,
  onRenameChat,
  onTogglePin,
  activeView = 'chat',
  onSelectView,
  savedAnswerCount = 0,
  isSidebarOpen,
  toggleSidebar
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [editingChatId, setEditingChatId] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const filteredChats = chats.filter(chat => {
    const query = searchQuery.toLowerCase().trim();
    if (!query) return true;
    const matchesTitle = chat.title?.toLowerCase().includes(query);
    const matchesMessages = chat.messages?.some(msg => 
      msg.text?.toLowerCase().includes(query)
    );
    return matchesTitle || matchesMessages;
  });
  const pinnedChats = filteredChats.filter(c => c.isPinned);
  const unpinnedChats = filteredChats.filter(c => !c.isPinned);
  const startEditing = (e, chat) => {
    e.stopPropagation();
    setEditingChatId(chat.id);
    setEditTitle(chat.title);
  };
  const saveRename = (e, id) => {
    e.stopPropagation();
    if (editTitle.trim()) {
      onRenameChat(id, editTitle.trim());
    }
    setEditingChatId(null);
  };
  return (
    <>
      {/* 📱 PORTAL BACKDROP SINK: Closes slide drawer cleanly if user clicks outside sidebar on mobile phones */}
      <style>{`
        @media (max-width: 768px) {
          .responsive-mobile-sidebar {
            position: fixed !important;
            top: 0;
            left: 0;
            height: 100vh !important;
            z-index: 9999 !important;
            width: 280px !important;
            transform: ${isSidebarOpen ? 'translateX(0)' : 'translateX(-100%)'} !important;
            box-shadow: ${isSidebarOpen ? '12px 0 30px rgba(0,0,0,0.6)' : 'none'} !important;
          }
          .mobile-sidebar-backdrop {
            display: ${isSidebarOpen ? 'block' : 'none'} !important;
            position: fixed !important;
            top: 0;
            left: 0;
            width: 100vw;
            height: 100vh;
            background: rgba(0, 0, 0, 0.4);
            backdrop-filter: blur(2px);
            z-index: 9998 !important;
          }
        }
      `}</style>
      {/* Outside Click Catcher Surface */}
      <div className="mobile-sidebar-backdrop" onClick={toggleSidebar} />
      <aside 
        className={`app-sidebar-pane responsive-mobile-sidebar ${isSidebarOpen ? 'is-expanded' : ''}`} 
        style={{ 
          display: 'flex', 
          flexDirection: 'column', 
          height: '100vh', 
          width: isSidebarOpen ? '260px' : '60px', 
          background: '#171717', 
          borderRight: '1px solid #2a2a35',
          transition: 'transform 0.25s cubic-bezier(0.4, 0, 0.2, 1), width 0.2s ease',
          overflow: 'hidden'
        }}
      >
        {/* Top section: sidebar toggle and new discussion button */}
        <div className="sidebar-control-header" style={{ 
          padding: '0.75rem 1rem', 
          display: 'flex', 
          alignItems: 'center', 
          gap: '8px',
          borderBottom: '1px solid #2a2a35'
        }}>
          <button className="sidebar-toggle-trigger" onClick={toggleSidebar} style={{
            background: 'transparent', border: '1px solid #333', color: '#fff', 
            borderRadius: '6px', cursor: 'pointer', padding: '0.5rem', display: 'flex', alignItems: 'center', justifyContent: 'center'
          }}>
            {isSidebarOpen ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
          </button>       
          {(isSidebarOpen || window.innerWidth <= 768) && (
            <button 
              className="action-btn-primary core-new-chat-btn" 
              onClick={() => { onNewChat(); if(window.innerWidth <= 768) toggleSidebar(); }}
              style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                padding: '0.5rem 0.75rem',
                background: '#202123',
                border: '1px solid #4d4d4d',
                borderRadius: '6px',
                color: '#fff',
                cursor: 'pointer',
                fontSize: '0.85rem',
                fontWeight: '500',
                textAlign: 'left'
              }}
            >
              <Plus className="icon-plus" size={16} /> New Discussion
            </button>
          )}
        </div>
        <div className="sidebar-view-navigation">
          <button
            type="button"
            className={`sidebar-view-button ${activeView === 'chat' ? 'is-active' : ''}`}
            onClick={() => onSelectView?.('chat')}
            title="Conversations"
          >
            <MessageCircle size={16} />
            {(isSidebarOpen || window.innerWidth <= 768) && <span>Conversations</span>}
          </button>
          <button
            type="button"
            className={`sidebar-view-button ${activeView === 'saved' ? 'is-active' : ''}`}
            onClick={() => onSelectView?.('saved')}
            title="Saved Answers"
          >
            <Bookmark size={16} />
            {(isSidebarOpen || window.innerWidth <= 768) && (
              <>
                <span>Saved Answers</span>
                <span className="sidebar-saved-count">{savedAnswerCount}</span>
              </>
            )}
          </button>
          <button
            type="button"
            className={`sidebar-view-button ${activeView === 'documents' ? 'is-active' : ''}`}
            onClick={() => onSelectView?.('documents')}
            title="Document Q&A"
          >
            <FileText size={16} />
            {(isSidebarOpen || window.innerWidth <= 768) && <span>Documents</span>}
          </button>
        </div>
        {/* Search conversations */}
        {(isSidebarOpen || window.innerWidth <= 768) && (
          <div className="sidebar-search-container" style={{ padding: '0.75rem 1rem', borderBottom: '1px solid #2a2a35' }}>
            <div className="search-input-wrapper" style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
              <Search className="search-icon" size={15} style={{ position: 'absolute', left: '10px', color: '#666' }} />
              <input
                type="text"
                placeholder="Search conversations..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  width: '100%',
                  padding: '0.5rem 0.5rem 0.5rem 2.2rem',
                  borderRadius: '6px',
                  border: '1px solid #343541',
                  background: '#202123',
                  color: '#fff',
                  fontSize: '0.85rem',
                  outline: 'none'
                }}
              />
              {searchQuery && (
                <button 
                  onClick={() => setSearchQuery('')}
                  style={{ position: 'absolute', right: '10px', background: 'none', border: 'none', color: '#aaa', cursor: 'pointer' }}
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        )}
        {/* 📜 MIDDLE SECTION 2: SCROLLABLE CHAT LISTING */}
        <div className="sidebar-scrollable-history-list" style={{ overflowY: 'auto', flex: 1, padding: '0.5rem' }}>
          {(isSidebarOpen || window.innerWidth <= 768) ? (
            <>
              {filteredChats.length === 0 && (
                <div style={{ textAlign: 'center', color: '#666', padding: '2rem 1rem', fontSize: '0.85rem' }}>
                  No discussions found.
                </div>
              )}
              {/* Pinned Section */}
              {pinnedChats.length > 0 && (
                <div style={{ marginBottom: '1rem' }}>
                  <span style={{ fontSize: '0.7rem', color: '#8e8ea0', fontWeight: '700', textTransform: 'uppercase', paddingLeft: '0.5rem' }}>Pinned</span>
                  <ul style={{ listStyle: 'none', padding: 0, margin: '0.25rem 0' }}>
                    {pinnedChats.map(chat => renderChatListItem(chat))}
                  </ul>
                </div>
              )}
              {/* Unpinned Section */}
              {unpinnedChats.length > 0 && (
                <div>
                  <span style={{ fontSize: '0.7rem', color: '#8e8ea0', fontWeight: '700', textTransform: 'uppercase', paddingLeft: '0.5rem' }}>All Chats</span>
                  <ul style={{ listStyle: 'none', padding: 0, margin: '0.25rem 0' }}>
                    {unpinnedChats.map(chat => renderChatListItem(chat))}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', marginTop: '0.5rem' }}>
              {chats.map(chat => (
                <button 
                  key={chat.id}
                  onClick={() => onSelectChat(chat.id)}
                  title={chat.title}
                  className={`collapsed-chat-history-entry ${chat.id === activeChatId ? 'is-active' : ''}`}
                  style={{
                    background: chat.id === activeChatId ? 'rgba(79, 70, 229, 0.2)' : 'transparent',
                    border: 'none', fontSize: '1.2rem', cursor: 'pointer', padding: '4px', borderRadius: '4px'
                  }}
                >
                  <MessageCircle size={18} />
                </button>
              ))}
            </div>
          )}
        </div>
        {/* Settings */}
        <div className="sidebar-footer-profile-bar" style={{
          padding: '0.5rem',
          borderTop: '1px solid #2a2a35',
          background: '#171717'
        }}>
          <button 
            onClick={() => {
              window.dispatchEvent(new CustomEvent('open-ai-settings'));
              if(window.innerWidth <= 768) toggleSidebar();
            }}
            title="Settings"
            className="sidebar-settings-button"
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: (isSidebarOpen || window.innerWidth <= 768) ? 'flex-start' : 'center',
              gap: '10px',
              padding: '0.6rem 0.75rem',
              background: 'transparent',
              border: 'none',
              borderRadius: '6px',
              color: '#fff',
              fontSize: '0.9rem',
              cursor: 'pointer',
              transition: 'background 0.2s'
            }}
            onMouseEnter={(e) => e.currentTarget.style.background = '#2a2b32'}
            onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
          >
            <Settings size={17} />
            {(isSidebarOpen || window.innerWidth <= 768) && <span style={{ fontWeight: '500' }}>Settings</span>}
          </button>
        </div>
      </aside>
    </>
  );
  function renderChatListItem(chat) {
    const isActive = chat.id === activeChatId;
    const isEditing = chat.id === editingChatId;
    return (
      <li 
        key={chat.id}
        onClick={() => {
          if (!isEditing) {
            onSelectChat(chat.id);
            if(window.innerWidth <= 768) toggleSidebar(); 
          }
        }}
        className={`chat-history-entry ${isActive ? 'is-active' : ''}`}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0.6rem 0.5rem',
          borderRadius: '6px',
          cursor: isEditing ? 'default' : 'pointer',
          marginBottom: '0.2rem',
          background: isActive ? '#2a2b32' : 'transparent',
          transition: 'background 0.2s'
        }}
        onMouseEnter={(e) => { if(!isActive) e.currentTarget.style.background = '#202123'; }}
        onMouseLeave={(e) => { if(!isActive) e.currentTarget.style.background = 'transparent'; }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, minWidth: 0 }}>
          <MessageCircle size={15} />
          {isEditing ? (
            <input
              type="text"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && saveRename(e, chat.id)}
              onClick={(e) => e.stopPropagation()}
              autoFocus
              className="chat-history-rename"
              style={{
                background: '#1a1a22', border: '1px solid #4f46e5', color: '#fff',
                padding: '0.1rem 0.3rem', borderRadius: '4px', fontSize: '0.8rem', width: '80%'
              }}
            />
          ) : (
            <span className="chat-history-title" style={{ fontSize: '0.85rem', color: '#ececf1', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {chat.title}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', gap: '4px' }}>
          {isEditing ? (
            <button className="chat-history-action" onClick={(e) => saveRename(e, chat.id)} aria-label="Save chat name" style={{ background: 'none', border: 'none', color: '#10b981', cursor: 'pointer', padding: '4px' }}><Save size={14} /></button>
          ) : (
            <>
              <button className="chat-history-action" onClick={(e) => { e.stopPropagation(); onTogglePin(chat.id); }} aria-label={chat.isPinned ? 'Unpin chat' : 'Pin chat'} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.8rem', padding: '4px' }}>
                {chat.isPinned ? <Pin size={14} /> : <PinOff size={14} />}
              </button>
              <button className="chat-history-action" onClick={(e) => startEditing(e, chat)} aria-label="Rename chat" style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.8rem', padding: '4px' }}><Edit3 size={14} /></button>
              <button className="chat-history-action" onClick={(e) => { e.stopPropagation(); onDeleteChat(chat.id); }} aria-label="Delete chat" style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.8rem', padding: '4px' }}><Trash2 size={14} /></button>
            </>
          )}
        </div>
      </li>
    );
  }
}