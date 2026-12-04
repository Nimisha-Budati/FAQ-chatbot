const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api';
const getAuthHeaders = () => {
  const token = localStorage.getItem('ai_faq_token');
  const cleanToken = token ? token.replace(/^"|"$/g, '') : '';
  return {
    'Content-Type': 'application/json',
    ...(cleanToken ? { 'Authorization': `Bearer ${cleanToken}` } : {})
  };
};
const getUploadHeaders = () => {
  const headers = getAuthHeaders();
  delete headers['Content-Type'];
  return headers;
};
export const api = {
  async createConversation(title, isPinned = false) {
    const response = await fetch(`${BASE_URL}/chat/conversations`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ title, isPinned })
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (!response.ok) throw new Error('Could not create the conversation.');
    return response.json();
  },
  async listConversations(search = '') {
    const query = search ? `?q=${encodeURIComponent(search)}` : '';
    const response = await fetch(`${BASE_URL}/chat/conversations${query}`, {
      method: 'GET',
      headers: getAuthHeaders()
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (!response.ok) throw new Error('Could not load conversations.');
    return response.json();
  },
  async getConversation(conversationId) {
    const response = await fetch(`${BASE_URL}/chat/conversations/${encodeURIComponent(conversationId)}`, {
      method: 'GET',
      headers: getAuthHeaders()
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (!response.ok) throw new Error('Could not load this conversation.');
    return response.json();
  },
  async renameConversation(conversationId, title) {
    const response = await fetch(`${BASE_URL}/chat/conversations/${encodeURIComponent(conversationId)}`, {
      method: 'PUT',
      headers: getAuthHeaders(),
      body: JSON.stringify({ title })
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (!response.ok) throw new Error('Could not rename the conversation.');
    return response.json();
  },
  async pinConversation(conversationId, isPinned) {
    const response = await fetch(`${BASE_URL}/chat/conversations/${encodeURIComponent(conversationId)}/pin`, {
      method: 'PATCH',
      headers: getAuthHeaders(),
      body: JSON.stringify({ isPinned })
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (!response.ok) throw new Error('Could not update the conversation.');
    return response.json();
  },
  async deleteConversation(conversationId) {
    const response = await fetch(`${BASE_URL}/chat/conversations/${encodeURIComponent(conversationId)}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (!response.ok) throw new Error('Could not delete the conversation.');
    return response.json();
  },
  async clearConversation(conversationId) {
    const response = await fetch(`${BASE_URL}/chat/conversations/${encodeURIComponent(conversationId)}/messages`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (!response.ok) throw new Error('Could not clear the conversation.');
    return response.json();
  },
  async summarizeConversation(conversationId, idempotencyKey) {
    const response = await fetch(`${BASE_URL}/chat/conversations/${encodeURIComponent(conversationId)}/summarize`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ idempotencyKey })
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (response.status === 429) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Too many summarization requests. Please wait and try again.');
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Could not summarize the conversation.');
    }
    return response.json();
  },
  async migrateConversations(conversations) {
    const response = await fetch(`${BASE_URL}/chat/conversations/migrate`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ conversations })
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (!response.ok) throw new Error('Could not migrate local conversations.');
    return response.json();
  },
  async logout() {
    const response = await fetch(`${BASE_URL}/auth/logout`, {
      method: 'POST',
      headers: getAuthHeaders()
    });
    return response.ok;
  },
  async sendQuery(message, languageCode = 'en-US', conversationId = null, idempotencyKey = null) {
    const storedThreshold = localStorage.getItem('ai_vector_threshold');
    const parsedThreshold = storedThreshold === null ? NaN : Number(storedThreshold);
    const threshold = Number.isFinite(parsedThreshold) ? parsedThreshold * 100 : 70;
    const response = await fetch(`${BASE_URL}/chat/query`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ message, languageCode, threshold, conversationId, idempotencyKey }),
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (response.status === 429) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Too many chat requests. Please wait and try again.');
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Network failure in processing chatbot query.');
    }
    return response.json();
  },
  async regenerateResponse(conversationId, messageId = null) {
    const storedThreshold = localStorage.getItem('ai_vector_threshold');
    const parsedThreshold = storedThreshold === null ? NaN : Number(storedThreshold);
    const threshold = Number.isFinite(parsedThreshold) ? parsedThreshold * 100 : 70;
    const response = await fetch(`${BASE_URL}/chat/conversations/${encodeURIComponent(conversationId)}/regenerate`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ messageId, threshold })
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (response.status === 429) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Too many requests. Please wait and try again.');
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not regenerate this response.');
    return data;
  },
  async submitFeedback(messageId, query, answer, feedbackType) {
    const response = await fetch(`${BASE_URL}/chat/feedback`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ messageId, query, answer, feedback: feedbackType }),
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (response.status === 429) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Too many feedback requests. Please wait and try again.');
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Network failure mapping analytics feedback.');
    }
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
  },
  async listSavedAnswers(search = '') {
    const query = search ? `?q=${encodeURIComponent(search)}` : '';
    const response = await fetch(`${BASE_URL}/saved-answers${query}`, {
      method: 'GET',
      headers: getAuthHeaders()
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (!response.ok) throw new Error('Could not load saved answers.');
    return response.json();
  },
  async saveAnswer(messageId) {
    const response = await fetch(`${BASE_URL}/saved-answers`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ messageId })
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not save this answer.');
    return data;
  },
  async removeSavedAnswer(savedAnswerId) {
    const response = await fetch(`${BASE_URL}/saved-answers/${encodeURIComponent(savedAnswerId)}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not remove this saved answer.');
    return data;
  },
  async listDocuments(search = '') {
    const query = search ? `?q=${encodeURIComponent(search)}` : '';
    const response = await fetch(`${BASE_URL}/documents${query}`, {
      method: 'GET',
      headers: getAuthHeaders()
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    if (!response.ok) throw new Error('Could not load your documents.');
    return response.json();
  },
  async getDocument(documentId) {
    const response = await fetch(`${BASE_URL}/documents/${encodeURIComponent(documentId)}`, {
      method: 'GET',
      headers: getAuthHeaders()
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || 'Could not load document status.');
      error.status = response.status;
      throw error;
    }
    return data;
  },
  async uploadDocument(file) {
    const formData = new FormData();
    formData.append('file', file);
    const response = await fetch(`${BASE_URL}/documents`, {
      method: 'POST',
      headers: getUploadHeaders(),
      body: formData
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not upload this PDF.');
    return data;
  },
  async askDocumentQuestion(documentId, question, history = []) {
    const response = await fetch(`${BASE_URL}/documents/${encodeURIComponent(documentId)}/ask`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify({ question, history })
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not answer from this document.');
    return data;
  },
  async deleteDocument(documentId) {
    const response = await fetch(`${BASE_URL}/documents/${encodeURIComponent(documentId)}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    });
    if (response.status === 401 || response.status === 403) return { authError: true };
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not delete this document.');
    return data;
  }
};