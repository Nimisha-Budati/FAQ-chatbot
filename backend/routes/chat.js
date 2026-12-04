import crypto from 'crypto';
import express from 'express';
import { faqService } from '../services/faqService.js';
import { pool, query } from '../db.js';
import { chatLimiter, summarizeLimiter } from '../middleware/rateLimitMiddleware.js';
import { summarizationService } from '../services/summarizationService.js';
import {
  validateChatMessage,
  validateFeedback,
  validateConversationId,
  validateConversationCreate,
  validateConversationRename,
  validateMigrationPayload
} from '../utils/validation.js';

const router = express.Router();

const getOwnedConversation = async (client, conversationId, userId) => {
  const result = await client.query(
    'SELECT id, title, is_pinned, migration_key, created_at, updated_at FROM conversations WHERE id = $1 AND user_id = $2',
    [conversationId, userId]
  );
  return result.rows[0] || null;
};

const serializeConversation = conversation => ({
  id: conversation.id,
  title: conversation.title,
  isPinned: conversation.is_pinned,
  migrationKey: conversation.migration_key,
  createdAt: conversation.created_at,
  updatedAt: conversation.updated_at
});

const serializeMessage = message => ({
  id: message.id,
  sender: message.role === 'assistant' ? 'bot' : 'user',
  text: message.content,
  timestamp: message.created_at,
  confidence: message.confidence,
  category: message.category,
  feedbackStatus: message.feedback_status,
  userQuery: message.metadata?.userQuery || null,
  sources: Array.isArray(message.metadata?.sources) ? message.metadata.sources : [],
  model: message.metadata?.model || null
});

router.post('/conversations', chatLimiter, async (req, res) => {
  try {
    const validation = validateConversationCreate(req.body);
    if (!validation.valid) return res.status(400).json({ error: validation.error });
    const id = crypto.randomUUID();
    const result = await query(
      `INSERT INTO conversations (id, user_id, title, is_pinned)
       VALUES ($1, $2, $3, $4)
       RETURNING id, title, is_pinned, migration_key, created_at, updated_at`,
      [id, req.user.userId, validation.value.title, validation.value.isPinned]
    );
    return res.status(201).json({ ...serializeConversation(result.rows[0]), messages: [] });
  } catch (error) {
    console.error('Create conversation error:', error);
    return res.status(500).json({ error: 'Could not create conversation.' });
  }
});

router.get('/conversations', async (req, res) => {
  try {
    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    let result;
    if (search) {
      result = await query(
        `SELECT DISTINCT c.id, c.title, c.is_pinned, c.migration_key, c.created_at, c.updated_at
         FROM conversations c
         LEFT JOIN chat_messages m ON m.conversation_id = c.id
         WHERE c.user_id = $1
           AND (lower(c.title) LIKE lower($2)
             OR lower(COALESCE(m.content, '')) LIKE lower($2))
         ORDER BY c.is_pinned DESC, c.updated_at DESC`,
        [req.user.userId, `%${search}%`]
      );
    } else {
      result = await query(
        `SELECT id, title, is_pinned, migration_key, created_at, updated_at
         FROM conversations WHERE user_id = $1
         ORDER BY is_pinned DESC, updated_at DESC`,
        [req.user.userId]
      );
    }
    return res.json(result.rows.map(serializeConversation));
  } catch (error) {
    console.error('List conversations error:', error);
    return res.status(500).json({ error: 'Could not load conversations.' });
  }
});

router.get('/conversations/:id', async (req, res) => {
  try {
    if (!validateConversationId(req.params.id)) return res.status(400).json({ error: 'Invalid conversation ID.' });
    const result = await query(
      `SELECT c.id, c.title, c.is_pinned, c.migration_key, c.created_at, c.updated_at,
              COALESCE(
                json_agg(
                  json_build_object(
                    'id', m.id,
                    'role', m.role,
                    'content', m.content,
                    'confidence', m.confidence,
                    'category', m.category,
                    'feedback_status', m.feedback_status,
                    'metadata', m.metadata,
                    'created_at', m.created_at
                  ) ORDER BY m.created_at ASC
                ) FILTER (WHERE m.id IS NOT NULL),
                '[]'::json
              ) AS messages
       FROM conversations c
       LEFT JOIN chat_messages m ON m.conversation_id = c.id
       WHERE c.id = $1 AND c.user_id = $2
       GROUP BY c.id`,
      [req.params.id, req.user.userId]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Conversation not found.' });
    const row = result.rows[0];
    return res.json({
      ...serializeConversation(row),
      messages: row.messages.map(message => serializeMessage({
        ...message,
        feedback_status: message.feedback_status
      }))
    });
  } catch (error) {
    console.error('Get conversation error:', error);
    return res.status(500).json({ error: 'Could not load conversation.' });
  }
});

router.put('/conversations/:id', async (req, res) => {
  try {
    if (!validateConversationId(req.params.id)) return res.status(400).json({ error: 'Invalid conversation ID.' });
    const validation = validateConversationRename(req.body);
    if (!validation.valid) return res.status(400).json({ error: validation.error });
    const result = await query(
      `UPDATE conversations SET title = $1, updated_at = NOW()
       WHERE id = $2 AND user_id = $3
       RETURNING id, title, is_pinned, migration_key, created_at, updated_at`,
      [validation.value, req.params.id, req.user.userId]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Conversation not found.' });
    return res.json(serializeConversation(result.rows[0]));
  } catch (error) {
    console.error('Rename conversation error:', error);
    return res.status(500).json({ error: 'Could not rename conversation.' });
  }
});

router.patch('/conversations/:id/pin', async (req, res) => {
  try {
    if (!validateConversationId(req.params.id)) return res.status(400).json({ error: 'Invalid conversation ID.' });
    if (typeof req.body?.isPinned !== 'boolean') {
      return res.status(400).json({ error: 'isPinned must be a boolean.' });
    }
    const result = await query(
      `UPDATE conversations SET is_pinned = $1, updated_at = NOW()
       WHERE id = $2 AND user_id = $3
       RETURNING id, title, is_pinned, migration_key, created_at, updated_at`,
      [req.body.isPinned, req.params.id, req.user.userId]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Conversation not found.' });
    return res.json(serializeConversation(result.rows[0]));
  } catch (error) {
    console.error('Pin conversation error:', error);
    return res.status(500).json({ error: 'Could not update conversation.' });
  }
});

router.delete('/conversations/:id', async (req, res) => {
  try {
    if (!validateConversationId(req.params.id)) return res.status(400).json({ error: 'Invalid conversation ID.' });
    const result = await query(
      'DELETE FROM conversations WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, req.user.userId]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Conversation not found.' });
    return res.json({ success: true });
  } catch (error) {
    console.error('Delete conversation error:', error);
    return res.status(500).json({ error: 'Could not delete conversation.' });
  }
});

router.delete('/conversations/:id/messages', async (req, res) => {
  try {
    if (!validateConversationId(req.params.id)) return res.status(400).json({ error: 'Invalid conversation ID.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const conversation = await getOwnedConversation(client, req.params.id, req.user.userId);
      if (!conversation) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Conversation not found.' });
      }
      await client.query('DELETE FROM chat_messages WHERE conversation_id = $1', [req.params.id]);
      await client.query('UPDATE conversations SET updated_at = NOW() WHERE id = $1', [req.params.id]);
      await client.query('COMMIT');
      return res.json({ success: true });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('Clear conversation error:', error);
    return res.status(500).json({ error: 'Could not clear conversation.' });
  }
});

router.post('/conversations/:id/summarize', summarizeLimiter, async (req, res) => {
  try {
    if (!validateConversationId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid conversation ID.' });
    }
    const idempotencyKey = typeof req.body?.idempotencyKey === 'string'
      ? req.body.idempotencyKey.trim().slice(0, 128)
      : null;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const conversation = await getOwnedConversation(client, req.params.id, req.user.userId);
      if (!conversation) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Conversation not found.' });
      }

      if (idempotencyKey) {
        const existing = await client.query(
          `SELECT id, content, metadata, created_at
           FROM chat_messages
           WHERE conversation_id = $1 AND user_id = $2
             AND idempotency_key = $3 AND role = 'assistant'
           LIMIT 1`,
          [req.params.id, req.user.userId, `summary:${idempotencyKey}`]
        );
        if (existing.rowCount > 0) {
          await client.query('COMMIT');
          return res.json({
            success: true,
            idempotent: true,
            messageId: existing.rows[0].id,
            summary: existing.rows[0].metadata?.summary || existing.rows[0].content,
            mainTopic: existing.rows[0].metadata?.mainTopic || null,
            discussionPoints: existing.rows[0].metadata?.discussionPoints || [],
            decisions: existing.rows[0].metadata?.decisions || [],
            actionItems: existing.rows[0].metadata?.actionItems || [],
            unresolvedQuestions: existing.rows[0].metadata?.unresolvedQuestions || [],
            method: existing.rows[0].metadata?.method || 'local-extractive',
            truncated: existing.rows[0].metadata?.truncated === true
          });
        }
      }

      const messagesResult = await client.query(
        `SELECT id, role, content, confidence, category, feedback_status, metadata, created_at
         FROM chat_messages
         WHERE conversation_id = $1 AND user_id = $2
         ORDER BY created_at ASC`,
        [req.params.id, req.user.userId]
      );
      if (messagesResult.rowCount === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'There are no messages in this conversation to summarize.' });
      }

      let generated;
      try {
        generated = await summarizationService.summarizeMessages(messagesResult.rows);
      } catch (error) {
        await client.query('ROLLBACK');
        console.error('Summarization engine error:', error);
        return res.status(503).json({
          error: 'Summarization is temporarily unavailable. Please try again.'
        });
      }

      const messageId = crypto.randomUUID();
      await client.query(
        `INSERT INTO chat_messages
         (id, conversation_id, user_id, role, content, confidence, category,
          idempotency_key, metadata)
         VALUES ($1, $2, $3, 'assistant', $4, NULL, 'Summary',
                 $5, $6)`,
        [
          messageId,
          req.params.id,
          req.user.userId,
          generated.summary,
          idempotencyKey ? `summary:${idempotencyKey}` : null,
          JSON.stringify({
            summary: generated.summary,
            mainTopic: generated.mainTopic,
            discussionPoints: generated.discussionPoints,
            decisions: generated.decisions,
            actionItems: generated.actionItems,
            unresolvedQuestions: generated.unresolvedQuestions,
            method: generated.method,
            truncated: generated.truncated
          })
        ]
      );
      await client.query(
        'UPDATE conversations SET updated_at = NOW() WHERE id = $1',
        [req.params.id]
      );
      await client.query('COMMIT');
      return res.json({
        success: true,
        idempotent: false,
        messageId,
        ...generated
      });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('Summarize conversation error:', error);
    return res.status(500).json({ error: 'Could not summarize the conversation.' });
  }
});

router.post('/conversations/migrate', chatLimiter, async (req, res) => {
  const validation = validateMigrationPayload(req.body);
  if (!validation.valid) return res.status(400).json({ error: validation.error });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const migrated = [];
    for (const local of validation.value) {
      const existing = await client.query(
        'SELECT id, title, is_pinned, migration_key, created_at, updated_at FROM conversations WHERE user_id = $1 AND migration_key = $2',
        [req.user.userId, local.id]
      );
      let conversation;
      if (existing.rowCount > 0) {
        conversation = existing.rows[0];
      } else {
        const created = await client.query(
          `INSERT INTO conversations
           (id, user_id, title, is_pinned, migration_key, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, COALESCE($6, NOW()), COALESCE($7, NOW()))
           RETURNING id, title, is_pinned, migration_key, created_at, updated_at`,
          [crypto.randomUUID(), req.user.userId, local.title, local.isPinned, local.id, local.createdAt, local.updatedAt]
        );
        conversation = created.rows[0];
      }
      if (existing.rowCount === 0) {
        for (const [index, message] of local.messages.entries()) {
          const messageId = message.id || crypto.randomUUID();
          await client.query(
            `INSERT INTO chat_messages
             (id, conversation_id, user_id, role, content, confidence, category, feedback_status, idempotency_key, metadata, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, '{}'::jsonb, COALESCE($10, NOW()))
             ON CONFLICT (id) DO NOTHING`,
            [
              messageId,
              conversation.id,
              req.user.userId,
              message.role,
              message.content,
              message.confidence,
              message.category,
              message.feedbackStatus,
              `migration:${local.id}:${index}`,
              message.timestamp
            ]
          );
        }
      }
      migrated.push({ localId: local.id, conversation: serializeConversation(conversation) });
    }
    await client.query('COMMIT');
    return res.status(200).json({ success: true, migrated });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Migration error:', error);
    return res.status(500).json({ error: 'Could not migrate local conversations.' });
  } finally {
    client.release();
  }
});

router.post('/query', chatLimiter, async (req, res) => {
  try {
    const validation = validateChatMessage(req.body);
    if (!validation.valid) return res.status(400).json({ error: validation.error });
    const { message, threshold } = validation.value;
    const currentUserId = req.user.userId;
    const conversationId = typeof req.body.conversationId === 'string' ? req.body.conversationId : null;
    const idempotencyKey = typeof req.body.idempotencyKey === 'string'
      ? req.body.idempotencyKey.trim().slice(0, 128)
      : null;
    const client = await pool.connect();
    let conversation;
    let userMessage;
    let assistantMessage;
    try {
      await client.query('BEGIN');
      if (idempotencyKey) {
        const existing = await client.query(
          `SELECT m.conversation_id, m.id, m.content, m.created_at,
                  a.id AS assistant_id, a.content AS assistant_content,
                  a.confidence, a.category, a.feedback_status, a.metadata,
                  a.created_at AS assistant_created_at
           FROM chat_messages m
           JOIN chat_messages a
             ON a.conversation_id = m.conversation_id
            AND a.idempotency_key = $3
           WHERE m.conversation_id IN (
             SELECT id FROM conversations WHERE user_id = $1
           ) AND m.idempotency_key = $2`,
          [currentUserId, idempotencyKey, `${idempotencyKey}:assistant`]
        );
        if (existing.rowCount > 0) {
          const row = existing.rows[0];
          await client.query('ROLLBACK');
          return res.json({
            answer: row.assistant_content,
            confidence: row.confidence,
            category: row.category || 'General',
            matched: row.metadata?.matched === true,
            sources: Array.isArray(row.metadata?.sources) ? row.metadata.sources : [],
            model: row.metadata?.model || null,
            conversationId: row.conversation_id,
            userMessageId: row.id,
            assistantMessageId: row.assistant_id,
            idempotent: true
          });
        }
      }
      if (conversationId) {
        if (!validateConversationId(conversationId)) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Invalid conversation ID.' });
        }
        conversation = await getOwnedConversation(client, conversationId, currentUserId);
        if (!conversation) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Conversation not found.' });
        }
      } else {
        const title = `New Discussion ${message.trim().slice(0, 50)}`;
        const created = await client.query(
          `INSERT INTO conversations (id, user_id, title)
           VALUES ($1, $2, $3)
           RETURNING id, title, is_pinned, migration_key, created_at, updated_at`,
          [crypto.randomUUID(), currentUserId, title]
        );
        conversation = created.rows[0];
      }

      const historyResult = await client.query(
        `SELECT role, content
         FROM chat_messages
         WHERE conversation_id = $1 AND user_id = $2
         ORDER BY created_at DESC
         LIMIT 8`,
        [conversation.id, currentUserId]
      );
      var recentHistory = historyResult.rows.reverse();

      const userMessageId = crypto.randomUUID();
      userMessage = await client.query(
        `INSERT INTO chat_messages
         (id, conversation_id, user_id, role, content, idempotency_key, metadata)
         VALUES ($1, $2, $3, 'user', $4, $5, $6)
         RETURNING id, content, created_at`,
        [
          userMessageId,
          conversation.id,
          currentUserId,
          message,
          idempotencyKey,
          JSON.stringify({ originalMessage: true })
        ]
      );
      await client.query(
        'UPDATE conversations SET updated_at = NOW() WHERE id = $1',
        [conversation.id]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    const safeThreshold = Math.min(100, Math.max(0, threshold));
    let result;
    try {
      result = await faqService.matchQuestion(message, currentUserId, safeThreshold, {
        history: recentHistory
      });
    } catch (error) {
      console.error('Semantic query error:', error);
      result = {
        answer: 'I could not reach the FAQ matching engine. Please try again.',
        confidence: 0,
        matched: false,
        category: 'System',
        sources: []
      };
    }

    const responseClient = await pool.connect();
    try {
      await responseClient.query('BEGIN');
      const assistantId = crypto.randomUUID();
      assistantMessage = await responseClient.query(
        `INSERT INTO chat_messages
         (id, conversation_id, user_id, role, content, confidence, category, idempotency_key, metadata)
         VALUES ($1, $2, $3, 'assistant', $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO NOTHING
         RETURNING id, content, created_at`,
        [
          assistantId,
          conversation.id,
          currentUserId,
          result.answer,
          result.confidence || 0,
          result.category || 'General',
          idempotencyKey ? `${idempotencyKey}:assistant` : null,
          JSON.stringify({
            userQuery: message,
            matched: result.matched === true,
            sources: result.sources || [],
            model: result.model || null
          })
        ]
      );
      await responseClient.query(
        'UPDATE conversations SET updated_at = NOW() WHERE id = $1',
        [conversation.id]
      );
      await responseClient.query(
        `INSERT INTO chat_questions (query, answer, confidence, matched, category, user_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [message, result.answer, result.confidence || 0, result.matched === true, result.category || 'General', currentUserId]
      );
      await responseClient.query('COMMIT');
    } catch (error) {
      await responseClient.query('ROLLBACK');
      throw error;
    } finally {
      responseClient.release();
    }
    return res.json({
      ...result,
      sources: result.sources || [],
      conversationId: conversation.id,
      userMessageId: userMessage.rows[0].id,
      assistantMessageId: assistantMessage.rows[0]?.id || null
    });
  } catch (error) {
    console.error('Error handling chat inquiry processing query:', error);
    return res.status(500).json({ error: 'Internal system AI process runtime failure.' });
  }
});

router.post('/conversations/:id/regenerate', chatLimiter, async (req, res) => {
  try {
    if (!validateConversationId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid conversation ID.' });
    }
    const currentUserId = req.user.userId;
    const messageId = typeof req.body?.messageId === 'string' ? req.body.messageId.trim() : '';
    const parsedThreshold = Number(req.body?.threshold);
    const safeThreshold = Number.isFinite(parsedThreshold)
      ? Math.min(100, Math.max(0, parsedThreshold))
      : 70;

    const client = await pool.connect();
    let targetAssistant = null;
    let targetQuery = '';
    let history = [];
    try {
      await client.query('BEGIN');
      const conversation = await getOwnedConversation(client, req.params.id, currentUserId);
      if (!conversation) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Conversation not found.' });
      }

      const allMessages = await client.query(
        `SELECT id, role, content, metadata, created_at
         FROM chat_messages
         WHERE conversation_id = $1 AND user_id = $2
         ORDER BY created_at ASC`,
        [req.params.id, currentUserId]
      );
      const rows = allMessages.rows;

      let targetIndex = -1;
      if (messageId) {
        targetIndex = rows.findIndex(item => item.id === messageId && item.role === 'assistant');
        if (targetIndex === -1) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: 'Target assistant message not found.' });
        }
        targetAssistant = rows[targetIndex];
      } else {
        for (let i = rows.length - 1; i >= 0; i -= 1) {
          if (rows[i].role === 'assistant') {
            targetIndex = i;
            targetAssistant = rows[i];
            break;
          }
        }
      }

      if (targetAssistant?.metadata?.userQuery) {
        targetQuery = String(targetAssistant.metadata.userQuery).trim();
      } else {
        const searchEnd = targetIndex >= 0 ? targetIndex : rows.length;
        for (let i = searchEnd - 1; i >= 0; i -= 1) {
          if (rows[i].role === 'user') {
            targetQuery = String(rows[i].content).trim();
            break;
          }
        }
      }

      if (!targetQuery) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'No user prompt found to regenerate.' });
      }

      const historyCutoff = targetIndex >= 0 ? targetIndex : rows.length;
      const priorRows = rows.slice(0, historyCutoff);
      if (priorRows.length > 0 && priorRows[priorRows.length - 1].role === 'user') {
        priorRows.pop();
      }
      history = priorRows.slice(-8).map(row => ({ role: row.role, content: row.content }));
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    let result;
    try {
      result = await faqService.matchQuestion(targetQuery, currentUserId, safeThreshold, { history });
    } catch (error) {
      console.error('Regenerate query error:', error);
      result = {
        answer: 'I could not reach the AI response engine. Please try again.',
        confidence: 0,
        matched: false,
        category: 'System',
        sources: []
      };
    }

    const updateClient = await pool.connect();
    let finalMessageId = targetAssistant?.id || crypto.randomUUID();
    try {
      await updateClient.query('BEGIN');
      const metadata = JSON.stringify({
        userQuery: targetQuery,
        matched: result.matched === true,
        sources: result.sources || [],
        model: result.model || null
      });
      if (targetAssistant) {
        await updateClient.query(
          `UPDATE chat_messages
           SET content = $1, confidence = $2, category = $3, feedback_status = NULL, metadata = $4
           WHERE id = $5 AND conversation_id = $6 AND user_id = $7`,
          [
            result.answer,
            result.confidence || 0,
            result.category || 'General',
            metadata,
            targetAssistant.id,
            req.params.id,
            currentUserId
          ]
        );
      } else {
        await updateClient.query(
          `INSERT INTO chat_messages
           (id, conversation_id, user_id, role, content, confidence, category, metadata)
           VALUES ($1, $2, $3, 'assistant', $4, $5, $6, $7)`,
          [
            finalMessageId,
            req.params.id,
            currentUserId,
            result.answer,
            result.confidence || 0,
            result.category || 'General',
            metadata
          ]
        );
      }
      await updateClient.query(
        'UPDATE conversations SET updated_at = NOW() WHERE id = $1',
        [req.params.id]
      );
      await updateClient.query('COMMIT');
    } catch (error) {
      await updateClient.query('ROLLBACK');
      throw error;
    } finally {
      updateClient.release();
    }

    return res.json({
      id: finalMessageId,
      answer: result.answer,
      confidence: result.confidence || 0,
      category: result.category || 'General',
      matched: result.matched === true,
      sources: result.sources || [],
      model: result.model || null,
      userQuery: targetQuery
    });
  } catch (error) {
    console.error('Regenerate error:', error);
    return res.status(500).json({ error: 'Could not regenerate the response.' });
  }
});

router.post('/feedback', async (req, res) => {
  try {
    const validation = validateFeedback(req.body);
    if (!validation.valid) return res.status(400).json({ error: validation.error });
    const { messageId, query: userQuery, answer, feedback } = validation.value;
    const currentUserId = req.user.userId;
    if (messageId) {
      await query(
        `UPDATE chat_messages SET feedback_status = $1
         WHERE id = $2 AND user_id = $3 AND role = 'assistant'`,
        [feedback, messageId, currentUserId]
      );
    }
    const output = await faqService.saveFeedback(
      messageId,
      userQuery,
      answer || 'Default System Response Vector Matched.',
      feedback,
      currentUserId
    );
    return res.json(output);
  } catch (error) {
    console.error('Error recording client feedback structure:', error);
    return res.status(500).json({ error: 'Could not record user feedback.' });
  }
});

router.get('/suggestions', async (req, res) => {
  try {
    const suggestions = await faqService.getSuggestedQuestions();
    return res.json(suggestions);
  } catch (error) {
    console.error('Error obtaining suggestions vectors:', error);
    return res.status(500).json({ error: 'Failed to access prompt options collections.' });
  }
});

export default router;
