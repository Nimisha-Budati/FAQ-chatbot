import React, { useState } from 'react';
import { BarChart3, CircleAlert, CircleCheck, CircleDot, ShieldCheck, Target } from 'lucide-react';
export default function AnalyticsDashboard({ chats = [] }) {
  const [timeFilter, setTimeFilter] = useState('all');
  const isWithinTimeRange = (timestampStr) => {
    if (timeFilter === 'all') return true;
    if (!timestampStr) return false;
    const messageDate = new Date(timestampStr);
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    switch (timeFilter) {
      case 'today':
        return messageDate >= startOfToday;
      case '7days':
        const sevenDaysAgo = new Date(startOfToday.getTime() - 7 * 24 * 60 * 60 * 1000);
        return messageDate >= sevenDaysAgo;
      case 'month':
        const thirtyDaysAgo = new Date(startOfToday.getTime() - 30 * 24 * 60 * 60 * 1000);
        return messageDate >= thirtyDaysAgo;
      default:
        return true;
    }
  };
  const totalUserQuestions = chats.reduce((acc, chat) => {
    if (!chat || !chat.messages) return acc;
    const filteredUserMsgs = chat.messages.filter(
      msg => msg && msg.sender === 'user' && isWithinTimeRange(msg.timestamp)
    );
    return acc + filteredUserMsgs.length;
  }, 0);
  const allBotMessages = chats.reduce((acc, chat) => {
    if (!chat || !chat.messages) return acc;
    const filteredBotMsgs = chat.messages.filter(
      msg => msg && msg.sender === 'bot' && isWithinTimeRange(msg.timestamp)
    );
    return [...acc, ...filteredBotMsgs];
  }, []);
  const categoryCounts = {};
  let totalConfidence = 0;
  let messagesWithConfidence = 0;
  allBotMessages.forEach(msg => {
    if (msg.category) {
      categoryCounts[msg.category] = (categoryCounts[msg.category] || 0) + 1;
    }
    if (msg.confidence !== undefined && msg.confidence !== null) {
      const rawConfidence = parseFloat(msg.confidence);
      if (!isNaN(rawConfidence)) {
        const normalConfidence = rawConfidence > 1 ? rawConfidence : rawConfidence * 100;
        totalConfidence += normalConfidence;
        messagesWithConfidence++;
      }
    }
  });
  const avgConfidenceNum = messagesWithConfidence > 0 ? totalConfidence / messagesWithConfidence : 0;
  const avgConfidence = avgConfidenceNum.toFixed(1);
  const sortedCategories = Object.entries(categoryCounts).sort((a, b) => b[1] - a[1]);
  const activeThreadsCount = chats.filter(chat => {
    if (!chat || !chat.messages) return false;
    return chat.messages.some(msg => isWithinTimeRange(msg.timestamp));
  }).length;
  return (
    <div className="analytics-dashboard-pane" style={{ padding: '1rem', color: '#fff' }}>
      {/* HEADER SECTION WITH FILTER CONTROL */}
      <div className="analytics-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '10px' }}>
        <h3 style={{ margin: 0, fontSize: '1.2rem', color: '#4f46e5', fontWeight: '600' }}>
          <BarChart3 size={17} /> Personal Session Intelligence
        </h3>  
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span className="analytics-filter-label" style={{ fontSize: '0.8rem', color: '#888' }}>Timeframe:</span>
          <select 
            className="analytics-filter"
            value={timeFilter} 
            onChange={(e) => setTimeFilter(e.target.value)}
            style={{
              background: '#16161a',
              color: '#fff',
              border: '1px solid #2a2a35',
              padding: '6px 12px',
              borderRadius: '6px',
              fontSize: '0.85rem',
              outline: 'none',
              cursor: 'pointer'
            }}
          >
            <option value="all">All Time</option>
            <option value="today">Today</option>
            <option value="7days">Last 7 Days</option>
            <option value="month">Last 30 Days</option>
          </select>
        </div>
      </div>
      {/* GRID LEVEL 1: HIGHLIGHT CARDS */}
      <div className="analytics-kpi-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '15px', marginBottom: '2rem' }}>
        <div className="analytics-kpi-card analytics-kpi-queries" style={{ background: '#16161a', padding: '1rem', borderRadius: '10px', border: '1px solid #2a2a35' }}>
          <span className="analytics-kpi-label" style={{ fontSize: '0.8rem', color: '#888', textTransform: 'uppercase', fontWeight: '600' }}>Queries</span>
          <p className="analytics-kpi-value" style={{ margin: '0.5rem 0 0 0', fontSize: '1.8rem', fontWeight: 'bold', color: '#fff' }}>{totalUserQuestions}</p>
        </div>
        <div className="analytics-kpi-card analytics-kpi-confidence" style={{ background: '#16161a', padding: '1rem', borderRadius: '10px', border: '1px solid #2a2a35' }}>
          <span className="analytics-kpi-label" style={{ fontSize: '0.8rem', color: '#888', textTransform: 'uppercase', fontWeight: '600' }}>Avg AI Confidence</span>
          <p className="analytics-kpi-value" style={{ margin: '0.5rem 0 0 0', fontSize: '1.8rem', fontWeight: 'bold', color: '#10b981' }}>{avgConfidence}%</p>
        </div>
        <div className="analytics-kpi-card analytics-kpi-threads" style={{ background: '#16161a', padding: '1rem', borderRadius: '10px', border: '1px solid #2a2a35' }}>
          <span className="analytics-kpi-label" style={{ fontSize: '0.8rem', color: '#888', textTransform: 'uppercase', fontWeight: '600' }}>Active Threads</span>
          <p className="analytics-kpi-value" style={{ margin: '0.5rem 0 0 0', fontSize: '1.8rem', fontWeight: 'bold', color: '#6366f1' }}>{activeThreadsCount}</p>
        </div>
      </div>
      {/* GRID LEVEL 2: DETAILED METRICS DISTRIBUTION */}
      <div className="analytics-panels" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '20px' }}>      
        {/* Topic Breakdown Bar Listing */}
        <div className="analytics-panel analytics-topic-panel" style={{ background: '#16161a', padding: '1.25rem', borderRadius: '12px', border: '1px solid #2a2a35' }}>
          <h4 className="analytics-section-title" style={{ margin: '0 0 1rem 0', fontSize: '0.9rem', color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            <Target size={16} /> Top Intent Categories
          </h4>        
          {sortedCategories.length === 0 ? (
            <p className="analytics-empty-state" style={{ color: '#6b7280', fontSize: '0.85rem', textAlign: 'center', marginTop: '2.5rem' }}>
              No classified interaction intents found for this timeline window.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {sortedCategories.slice(0, 5).map(([category, count]) => {
                const totalBotCount = allBotMessages.length;
                const percentageNum = totalBotCount > 0 ? (count / totalBotCount) * 100 : 0;
                const percentageStr = percentageNum.toFixed(0);
                return (
                  <div key={category} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem' }}>
                      <span className="analytics-category-label" style={{ color: '#e5e7eb', fontWeight: '500' }}>{category}</span>
                      <span className="analytics-category-count" style={{ color: '#9ca3af' }}>{count} hits ({percentageStr}%)</span>
                    </div>
                    {/* Visual Progress Bar Track */}
                    <div className="analytics-progress-track" style={{ width: '100%', height: '8px', background: '#1f2937', borderRadius: '999px', overflow: 'hidden' }}>
                      <div className="analytics-progress-fill" style={{ 
                        width: `${percentageStr}%`, 
                        height: '100%', 
                        background: '#4f46e5', 
                        borderRadius: '999px',
                        transition: 'width 0.5s ease-out' 
                      }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {/* Confidence Health Gauge */}
        <div className="analytics-panel analytics-health-panel" style={{ background: '#16161a', padding: '1.25rem', borderRadius: '12px', border: '1px solid #2a2a35', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div>
            <h4 className="analytics-section-title" style={{ margin: '0 0 1rem 0', fontSize: '0.9rem', color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              <ShieldCheck size={16} /> Match Score Health
            </h4>
            <p className="analytics-description" style={{ fontSize: '0.85rem', color: '#888', margin: '0 0 1.5rem 0' }}>
              Reflects mathematical vector similarity metrics calculated across selected interactions.
            </p>
          </div>          
          <div style={{ textAlign: 'center', paddingBottom: '1rem' }}>
            <div className="analytics-gauge" style={{ 
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center', 
              width: '100px', height: '100px', borderRadius: '50%', 
              border: `6px solid ${avgConfidenceNum >= 75 ? '#10b981' : avgConfidenceNum > 0 ? '#f59e0b' : '#3a3a45'}`,
              fontSize: '1.4rem', fontWeight: 'bold', transition: 'border-color 0.3s ease'
            }}>
              {avgConfidence}%
            </div>
            <p className="analytics-gauge-caption" style={{ fontSize: '0.8rem', color: '#aaa', marginTop: '1rem', margin: 0 }}>
              {avgConfidenceNum === 0 ? <><CircleDot size={13} /> No data available</> : avgConfidenceNum >= 75 ? <><CircleCheck size={13} /> AI responses are highly relevant</> : <><CircleAlert size={13} /> Try rephrasing your parameters</>}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}