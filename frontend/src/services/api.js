const BASE_URL = 'http://localhost:3000/api';
const getAuthHeaders = () => {
  const token = localStorage.getItem('ai_faq_token');
  const cleanToken = token ? token.replace(/^"|"$/g, '') : '';
  return {
    'Content-Type': 'application/json',
    ...(cleanToken ? { 'Authorization': `Bearer ${cleanToken}` } : {})
  };
};
export const api = {
  async sendQuery(message, languageCode = 'en-US') {
    const storedThreshold = localStorage.getItem('ai_vector_threshold');
    const parsedThreshold = storedThreshold === null ? NaN : Number(storedThreshold);
    const threshold = Number.isFinite(parsedThreshold) ? parsedThreshold * 100 : 70;
    const response = await fetch(`${BASE_URL}/chat/query`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ message, languageCode, threshold }),
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (!response.ok) throw new Error('Network failure in processing chatbot query.');
    return response.json();
  },
  async submitFeedback(messageId, query, answer, feedbackType) {
    const response = await fetch(`${BASE_URL}/chat/feedback`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ messageId, query, answer, feedback: feedbackType }),
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (!response.ok) throw new Error('Network failure mapping analytics feedback.');
    return response.json();
  },
  async getSuggestions() {
    const response = await fetch(`${BASE_URL}/chat/suggestions`, {
      method: 'GET',
      headers: getAuthHeaders()
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (!response.ok) throw new Error('Network failure loading prompt states.');
    return response.json();
  }
};