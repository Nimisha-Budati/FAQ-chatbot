export const validationError = (res, message) => res.status(400).json({ error: message });

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export const validateRegistration = body => {
  if (!isPlainObject(body)) return { valid: false, error: 'A valid registration payload is required.' };
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (name && name.length > 80) return { valid: false, error: 'Name must be 80 characters or fewer.' };
  if (!email || !password) return { valid: false, error: 'Email and password are required.' };
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  if (password.length < 8 || password.length > 128) {
    return { valid: false, error: 'Password must be between 8 and 128 characters.' };
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return { valid: false, error: 'Password must include uppercase, lowercase, and numeric characters.' };
  }
  return { valid: true, value: { name: name || 'User', email, password } };
};

export const validateLogin = body => {
  if (!isPlainObject(body)) return { valid: false, error: 'A valid login payload is required.' };
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const mode = body.mode === 'admin' ? 'admin' : 'user';
  if (!email || !password) return { valid: false, error: 'Please enter both email and password.' };
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  if (password.length > 128) return { valid: false, error: 'Invalid email or password credentials.' };
  return { valid: true, value: { email: email.toLowerCase(), password, mode } };
};

export const validateChatMessage = body => {
  if (!isPlainObject(body)) return { valid: false, error: 'A valid chat payload is required.' };
  if (typeof body.message !== 'string') return { valid: false, error: 'Question must be text.' };
  const message = body.message.trim();
  if (!message) return { valid: false, error: 'Question cannot be empty.' };
  if (message.length > 2000) return { valid: false, error: 'Question must be 2000 characters or fewer.' };

  let threshold = 70;
  if (body.threshold !== undefined && body.threshold !== null && body.threshold !== '') {
    if (typeof body.threshold !== 'number' && typeof body.threshold !== 'string') {
      return { valid: false, error: 'Threshold must be a number.' };
    }
    const parsed = Number(body.threshold);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      return { valid: false, error: 'Threshold must be between 0 and 100.' };
    }
    threshold = parsed;
  }
  return { valid: true, value: { message, threshold } };
};

export const validateFeedback = body => {
  if (!isPlainObject(body)) return { valid: false, error: 'A valid feedback payload is required.' };
  if (typeof body.query !== 'string' || !body.query.trim()) {
    return { valid: false, error: 'Question is required for feedback.' };
  }
  if (body.query.trim().length > 2000) return { valid: false, error: 'Question is too long.' };

  const feedback = body.feedback;
  if (!['helpful', 'not_helpful', 'unhelpful'].includes(feedback)) {
    return { valid: false, error: 'Feedback must be helpful or not_helpful.' };
  }
  const answer = typeof body.answer === 'string' ? body.answer.trim() : '';
  if (answer.length > 5000) return { valid: false, error: 'Answer is too long.' };

  if (body.messageId !== undefined && body.messageId !== null && typeof body.messageId !== 'string') {
    return { valid: false, error: 'Message ID must be text.' };
  }
  const messageId = typeof body.messageId === 'string' ? body.messageId.trim() : null;
  if (messageId && messageId.length > 128) return { valid: false, error: 'Message ID is too long.' };
  return {
    valid: true,
    value: {
      messageId,
      query: body.query.trim(),
      answer,
      feedback: feedback === 'not_helpful' ? 'unhelpful' : feedback
    }
  };
};

export const validateFaq = body => {
  if (!isPlainObject(body)) return { valid: false, error: 'A valid FAQ payload is required.' };
  const source = body.newFaq && isPlainObject(body.newFaq) ? body.newFaq : body;
  const question = typeof source.question === 'string' ? source.question.trim() : '';
  const answer = typeof source.answer === 'string' ? source.answer.trim() : '';
  const category = typeof source.category === 'string' && source.category.trim()
    ? source.category.trim()
    : 'General';
  if (!question || !answer) return { valid: false, error: 'Question and answer are required.' };
  if (question.length > 500) return { valid: false, error: 'Question must be 500 characters or fewer.' };
  if (answer.length > 5000) return { valid: false, error: 'Answer must be 5000 characters or fewer.' };
  if (category.length > 50) return { valid: false, error: 'Category must be 50 characters or fewer.' };
  return { valid: true, value: { question, answer, category } };
};

export const validatePositiveId = value => (
  typeof value === 'string' && /^\d+$/.test(value) && Number(value) > 0
);

export const validateConversationId = value => (
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)
);

export const validateConversationCreate = body => {
  if (!isPlainObject(body)) return { valid: false, error: 'A valid conversation payload is required.' };
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (title.length > 120) return { valid: false, error: 'Conversation title must be 120 characters or fewer.' };
  const isPinned = typeof body.isPinned === 'boolean' ? body.isPinned : false;
  return { valid: true, value: { title: title || 'New Discussion', isPinned } };
};

export const validateConversationRename = body => {
  if (!isPlainObject(body) || typeof body.title !== 'string') {
    return { valid: false, error: 'A conversation title is required.' };
  }
  const title = body.title.trim();
  if (!title) return { valid: false, error: 'Conversation title cannot be empty.' };
  if (title.length > 120) return { valid: false, error: 'Conversation title must be 120 characters or fewer.' };
  return { valid: true, value: title };
};

export const validateMigrationPayload = body => {
  if (!isPlainObject(body) || !Array.isArray(body.conversations)) {
    return { valid: false, error: 'A conversations array is required.' };
  }
  if (body.conversations.length > 100) {
    return { valid: false, error: 'A maximum of 100 conversations can be migrated at once.' };
  }
  const conversations = [];
  for (const item of body.conversations) {
    if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id.trim()) {
      return { valid: false, error: 'Every conversation must include a valid local ID.' };
    }
    if (!validateConversationId(item.id.trim())) {
      return { valid: false, error: 'A local conversation ID contains unsupported characters.' };
    }
    const title = typeof item.title === 'string' ? item.title.trim() : 'New Discussion';
    if (!title || title.length > 120) {
      return { valid: false, error: 'Migrated conversation titles must be 1-120 characters.' };
    }
    if (!Array.isArray(item.messages)) {
      return { valid: false, error: 'Every migrated conversation must include a messages array.' };
    }
    if (item.messages.length > 1000) {
      return { valid: false, error: 'A migrated conversation cannot contain more than 1000 messages.' };
    }
    const messages = [];
    for (const message of item.messages) {
      if (!isPlainObject(message)) return { valid: false, error: 'Every migrated message must be an object.' };
      const role = message.sender === 'user' ? 'user'
        : message.sender === 'bot' ? 'assistant'
        : null;
      if (!role || typeof message.text !== 'string' || !message.text.trim()) {
        return { valid: false, error: 'Migrated messages require a valid sender and text.' };
      }
      if (message.text.trim().length > 5000) {
        return { valid: false, error: 'A migrated message exceeds the 5000-character limit.' };
      }
      const confidence = Number.isFinite(Number(message.confidence))
        ? Math.min(100, Math.max(0, Math.round(Number(message.confidence))))
        : null;
      const category = typeof message.category === 'string'
        ? message.category.trim().slice(0, 50)
        : null;
      const feedbackStatus = ['helpful', 'not_helpful', 'unhelpful'].includes(message.feedbackStatus)
        ? message.feedbackStatus
        : null;
      messages.push({
        id: typeof message.id === 'string' && validateConversationId(message.id) ? message.id : null,
        role,
        content: message.text.trim(),
        confidence,
        category,
        feedbackStatus,
        timestamp: typeof message.timestamp === 'string' && !Number.isNaN(Date.parse(message.timestamp))
          ? new Date(message.timestamp).toISOString()
          : null
      });
    }
    conversations.push({
      id: item.id.trim(),
      title,
      isPinned: item.isPinned === true,
      createdAt: typeof item.createdAt === 'string' && !Number.isNaN(Date.parse(item.createdAt))
        ? new Date(item.createdAt).toISOString()
        : null,
      updatedAt: typeof item.updatedAt === 'string' && !Number.isNaN(Date.parse(item.updatedAt))
        ? new Date(item.updatedAt).toISOString()
        : null,
      messages
    });
  }
  return { valid: true, value: conversations };
};
