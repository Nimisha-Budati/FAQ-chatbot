import React, { useState, useEffect } from 'react';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
export default function FeedbackButtons({ savedFeedback, onFeedbackSubmit }) {
  const [status, setStatus] = useState(savedFeedback || null);
  useEffect(() => {
    setStatus(savedFeedback || null);
  }, [savedFeedback]);
  const handleFeedback = (type) => {
    if (status === type) return;
    setStatus(type);
    onFeedbackSubmit(type); 
  };
  return (
    <div className="feedback-wrapper">
      <span className="feedback-label">Was this response helpful?</span>
      <div className="feedback-actions">
        <button 
          type="button"
          className={`feedback-btn ${status === 'helpful' ? 'active-good' : ''}`} 
          onClick={() => handleFeedback('helpful')}
          title="Helpful"
        >
          <ThumbsUp size={14} /> Nice
        </button>
        <button 
          type="button"
          className={`feedback-btn ${status === 'not_helpful' || status === 'unhelpful' ? 'active-bad' : ''}`} 
          onClick={() => handleFeedback('not_helpful')}
          title="Not Helpful"
        >
          <ThumbsDown size={14} /> Not matching
        </button>
      </div>
    </div>
  );
}