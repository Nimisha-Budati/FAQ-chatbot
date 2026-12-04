import crypto from 'crypto';
import express from 'express';
import { pool } from '../db.js';
import { chatLimiter } from '../middleware/rateLimitMiddleware.js';
import { validateConversationId } from '../utils/validation.js';

const serializeSavedAnswer = row => {
  const conversationAvailable = row.conversation_available_id !== undefined
    ? Boolean(row.conversation_available_id)
    : Boolean(row.source_conversation_id);
  return {
    id: row.id,
    messageId: row.source_message_id,
    conversationId: conversationAvailable
      ? row.conversation_available_id || row.source_conversation_id
      : null,
    conversationAvailable,
    conversationTitle: row.conversation_title || row.original_conversation_title,
    answer: row.answer_content,
    metadata: row.source_metadata,
    savedAt: row.created_at
  };
};

export const createSavedAnswersRouter = (database = pool, limiter = chatLimiter) => {
  const router = express.Router();
  router.use((req, res, next) => {
    if (typeof req.user?.userId !== 'string' || !req.user.userId) {
      return res.status(401).json({ error: 'Authentication is required.' });
    }
    return next();
  });

  router.get('/', limiter, async (req, res) => {
    try {
      const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
      const result = await database.query(
        `SELECT b.id, b.source_message_id, b.source_conversation_id,
                b.original_conversation_title, b.answer_content, b.source_metadata,
                b.created_at, c.id AS conversation_available_id, c.title AS conversation_title
         FROM saved_answers b
         LEFT JOIN conversations c
           ON c.id = b.source_conversation_id AND c.user_id = b.user_id
         WHERE b.user_id = $1
           AND ($2 = '' OR b.answer_content ILIKE $3)
         ORDER BY b.created_at DESC, b.id`,
        [req.user.userId, search, `%${search}%`]
      );
      return res.json(result.rows.map(serializeSavedAnswer));
    } catch (error) {
      console.error('List saved answers error:', error);
      return res.status(500).json({ error: 'Could not load saved answers.' });
    }
  });

  router.post('/', limiter, async (req, res) => {
    try {
      const messageId = typeof req.body?.messageId === 'string' ? req.body.messageId.trim() : '';
      if (!validateConversationId(messageId)) {
        return res.status(400).json({ error: 'A valid assistant message ID is required.' });
      }

      const result = await database.query(
        `INSERT INTO saved_answers
           (id, user_id, source_conversation_id, source_message_id,
            original_conversation_title, answer_content, source_metadata)
         SELECT $1, m.user_id, m.conversation_id, m.id, c.title, m.content,
                jsonb_build_object('confidence', m.confidence, 'category', m.category)
         FROM chat_messages m
         JOIN conversations c ON c.id = m.conversation_id AND c.user_id = m.user_id
         WHERE m.id = $2 AND m.user_id = $3 AND m.role = 'assistant'
         ON CONFLICT (user_id, source_message_id)
           WHERE source_message_id IS NOT NULL
         DO NOTHING
         RETURNING id, source_message_id, source_conversation_id,
                   original_conversation_title, answer_content, source_metadata, created_at`,
        [crypto.randomUUID(), messageId, req.user.userId]
      );

      if (result.rowCount > 0) {
        return res.status(201).json({
          saved: true,
          alreadySaved: false,
          answer: serializeSavedAnswer(result.rows[0])
        });
      }

      const existing = await database.query(
        `SELECT b.id, b.source_message_id, b.source_conversation_id,
                b.original_conversation_title, b.answer_content, b.source_metadata,
                b.created_at, c.id AS conversation_available_id, c.title AS conversation_title
         FROM saved_answers b
         LEFT JOIN conversations c
           ON c.id = b.source_conversation_id AND c.user_id = b.user_id
         WHERE b.user_id = $1 AND b.source_message_id = $2`,
        [req.user.userId, messageId]
      );
      if (existing.rowCount > 0) {
        return res.status(200).json({
          saved: true,
          alreadySaved: true,
          answer: serializeSavedAnswer(existing.rows[0])
        });
      }
      return res.status(404).json({ error: 'Assistant message not found.' });
    } catch (error) {
      console.error('Save answer error:', error);
      return res.status(500).json({ error: 'Could not save this answer.' });
    }
  });

  router.delete('/:id', limiter, async (req, res) => {
    try {
      if (!validateConversationId(req.params.id)) {
        return res.status(400).json({ error: 'Invalid saved answer ID.' });
      }
      const result = await database.query(
        'DELETE FROM saved_answers WHERE id = $1 AND user_id = $2 RETURNING id',
        [req.params.id, req.user.userId]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: 'Saved answer not found.' });
      }
      return res.json({ success: true });
    } catch (error) {
      console.error('Remove saved answer error:', error);
      return res.status(500).json({ error: 'Could not remove this saved answer.' });
    }
  });

  return router;
};

export default createSavedAnswersRouter();
