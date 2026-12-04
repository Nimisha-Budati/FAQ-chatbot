import express from 'express';
import { faqService } from '../services/faqService.js';
import { pool, query } from '../db.js';
import { requireAdmin } from '../middleware/authMiddleware.js';
import { validateFaq, validatePositiveId } from '../utils/validation.js';
const router = express.Router();
router.use(requireAdmin);
router.get('/metrics', async (req, res) => {
  try {
        const [userResult, faqResult, feedbackResult, unansweredResult, chatResult] = await Promise.all([
      query('SELECT COUNT(*)::int AS count FROM users'),
      query('SELECT COUNT(*)::int AS count FROM faqs'),
      query('SELECT feedback FROM feedback'),
      query(`SELECT id, query, detected_confidence AS "detectedConfidence", user_id AS "userId", created_at AS timestamp
            FROM unanswered_questions ORDER BY id`),
          query(`SELECT COUNT(*)::int AS "totalChatQuestions",
              COALESCE(ROUND(AVG(confidence)), 0)::int AS "averageConfidence"
            FROM chat_questions`)
    ]);
    const userFeedback = feedbackResult.rows;
    const userUnanswered = unansweredResult.rows;
    const helpfulCount = userFeedback.filter(f => f.feedback === 'helpful').length;
    const satisfactionRate = userFeedback.length > 0 
      ? Math.round((helpfulCount / userFeedback.length) * 100) 
      : 100;
    res.json({
      totalUsers: userResult.rows[0].count,
      totalFAQs: faqResult.rows[0].count,
      totalChatQuestions: chatResult.rows[0].totalChatQuestions,
      averageConfidence: chatResult.rows[0].averageConfidence,
      totalFeedback: userFeedback.length,
      unansweredCount: userUnanswered.length,
      satisfactionRate,
      unansweredLogs: userUnanswered.slice(-10).reverse()
    });
  } catch (error) {
    console.error("Admin metrics error:", error);
    res.status(500).json({ error: 'Failed to compile dashboard metrics.' });
  }
});
router.get('/faq/all', async (req, res) => {
  try {
    const currentUserId = req.user.userId;
    const allFaqs = await query(`SELECT id, question, answer, category, user_id AS "userId"
                                 FROM faqs ORDER BY id`);
    res.json(allFaqs.rows.map((faq, originalIndex) => ({ ...faq, originalIndex })));
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve active knowledge stream.' });
  }
});
router.get('/feedback/all', async (req, res) => {
  try {
    const result = await query(`SELECT message_id AS "messageId", query, answer, feedback,
                       user_id AS "userId", created_at AS timestamp
             FROM feedback ORDER BY id DESC`);
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve user telemetry logs.' });
  }
});
router.post('/faq/add', async (req, res) => {
  try {
    const validation = validateFaq(req.body);
    if (!validation.valid) return res.status(400).json({ error: validation.error });
    const { question, answer, category } = validation.value;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'INSERT INTO faqs (question, answer, category, user_id) VALUES ($1, $2, $3, $4)',
        [question, answer, category, req.user.userId]
      );
      const allFaqs = await client.query('SELECT question, answer, category FROM faqs ORDER BY id');
      const snapshot = await faqService.prepareReload(allFaqs.rows);
      await client.query('COMMIT');
      faqService.activateReload(snapshot);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    res.json({ success: true });
  } catch (error) {
    console.error('FAQ add error:', error);
    res.status(500).json({ error: 'Failed updating knowledge database.' });
  }
});
router.put('/faq/update/:id', async (req, res) => {
  try {
    const rawId = req.params.id;
    if (!validatePositiveId(rawId)) return res.status(400).json({ error: 'FAQ ID must be a positive integer.' });
    const validation = validateFaq(req.body);
    if (!validation.valid) return res.status(400).json({ error: validation.error });
    const { question, answer, category } = validation.value;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const updated = await client.query(
        'UPDATE faqs SET question = $1, answer = $2, category = $3 WHERE id = $4 RETURNING id',
        [question, answer, category, Number(rawId)]
      );
      if (updated.rowCount === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Target FAQ not found.' });
      }
      const allFaqs = await client.query('SELECT question, answer, category FROM faqs ORDER BY id');
      const snapshot = await faqService.prepareReload(allFaqs.rows);
      await client.query('COMMIT');
      faqService.activateReload(snapshot);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    res.json({ success: true });
  } catch (error) {
    console.error('FAQ update error:', error);
    res.status(500).json({ error: 'Failed to alter database records.' });
  }
});
router.delete('/faq/delete/:id', async (req, res) => {
  try {
    const rawId = req.params.id;
    if (!validatePositiveId(rawId)) return res.status(400).json({ error: 'FAQ ID must be a positive integer.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const deleted = await client.query('DELETE FROM faqs WHERE id = $1 RETURNING id', [Number(rawId)]);
      if (deleted.rowCount === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Target FAQ not found.' });
      }
      const allFaqs = await client.query('SELECT question, answer, category FROM faqs ORDER BY id');
      const snapshot = await faqService.prepareReload(allFaqs.rows);
      await client.query('COMMIT');
      faqService.activateReload(snapshot);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    res.json({ success: true });
  } catch (error) {
    console.error('FAQ delete error:', error);
    res.status(500).json({ error: 'Failed removing element from disk array.' });
  }
});
router.delete('/unanswered/delete/:id', async (req, res) => {
  try {
    if (!validatePositiveId(req.params.id)) {
      return res.status(400).json({ error: 'Unanswered log ID must be a positive integer.' });
    }
    const logId = Number(req.params.id);
    const result = await query(
      'DELETE FROM unanswered_questions WHERE id = $1 RETURNING id',
      [logId]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Unanswered log not found.' });
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed removing latent failure records.' });
  }
});
router.post('/faq/train/:id', async (req, res) => {
  try {
    if (!validatePositiveId(req.params.id)) {
      return res.status(400).json({ error: 'Unanswered log ID must be a positive integer.' });
    }
    const validation = validateFaq(req.body);
    if (!validation.valid) return res.status(400).json({ error: validation.error });
    const { question, answer, category } = validation.value;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const unresolved = await client.query(
        'SELECT id FROM unanswered_questions WHERE id = $1',
        [Number(req.params.id)]
      );
      if (unresolved.rowCount === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Unanswered log not found.' });
      }
      await client.query(
        'INSERT INTO faqs (question, answer, category, user_id) VALUES ($1, $2, $3, $4)',
        [question, answer, category, req.user.userId]
      );
      await client.query('DELETE FROM unanswered_questions WHERE id = $1', [Number(req.params.id)]);
      const allFaqs = await client.query('SELECT question, answer, category FROM faqs ORDER BY id');
      const snapshot = await faqService.prepareReload(allFaqs.rows);
      await client.query('COMMIT');
      faqService.activateReload(snapshot);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return res.json({ success: true });
  } catch (error) {
    console.error('FAQ training error:', error);
    return res.status(500).json({ error: 'Failed to train the FAQ knowledge base.' });
  }
});
router.get('/users', async (req, res) => {
  try {
    const result = await query(
      'SELECT id, name, email, role, created_at AS "createdAt" FROM users ORDER BY created_at DESC'
    );
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve user directory.' });
  }
});
router.get('/user-activity', async (req, res) => {
  try {
    const result = await query(`
      SELECT u.id, u.name, u.email, u.role,
             COUNT(DISTINCT cq.id)::int AS "questionCount",
             COUNT(DISTINCT f.id)::int AS "feedbackCount",
             COUNT(DISTINCT uq.id)::int AS "unansweredCount",
             GREATEST(MAX(cq.created_at), MAX(f.created_at), MAX(uq.created_at)) AS "lastActive"
      FROM users u
      LEFT JOIN chat_questions cq ON cq.user_id = u.id
      LEFT JOIN feedback f ON f.user_id = u.id
      LEFT JOIN unanswered_questions uq ON uq.user_id = u.id
      GROUP BY u.id, u.name, u.email, u.role
      ORDER BY "questionCount" DESC, "lastActive" DESC NULLS LAST
    `);
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve user activity.' });
  }
});
export default router;