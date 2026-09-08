import React from 'react';
import { Lightbulb } from 'lucide-react';
export default function SuggestedQuestions({ prompts, onPromptSelect }) {
  const quickQuestions = prompts?.length > 0 ? prompts.slice(0, 4) : [
    'What is this FAQ chatbot?',
    'What is React?',
    'How do I create a new chat?',
    'How do I change the theme?'
  ];
  return (
    <div className="suggestions-wrapper">
      <p className="suggestions-title"><Lightbulb size={15} /> Quick questions</p>
      <div className="suggestions-grid">
        {quickQuestions.map((question, idx) => (
          <button 
            type="button"
            key={idx} 
            className="suggestion-card" 
            onClick={() => onPromptSelect(question)}
          >
            {question}
          </button>
        ))}
      </div>
    </div>
  );
}