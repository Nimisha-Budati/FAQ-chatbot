import express from 'express';
import { faqService } from '../services/faqService.js';
import { query } from '../db.js';
const router = express.Router();
router.get('/metrics', async (req, res) => {
  try {
    if (!req.user || !req.user.userId) {
      return res.status(401).json({ error: 'Unauthorized: Missing session identification.' });
    }
    const currentUserId = req.user.userId;
    const [faqResult, feedbackResult, unansweredResult] = await Promise.all([
      query('SELECT COUNT(*)::int AS count FROM faqs WHERE user_id = $1', [currentUserId]),
      query('SELECT feedback FROM feedback WHERE user_id = $1', [currentUserId]),
      query(`SELECT id, query, detected_confidence AS "detectedConfidence", user_id AS "userId", created_at AS timestamp
             FROM unanswered_questions WHERE user_id = $1 ORDER BY id`, [currentUserId])
    ]);
    const userFeedback = feedbackResult.rows;
    const userUnanswered = unansweredResult.rows;
    const helpfulCount = userFeedback.filter(f => f.feedback === 'helpful').length;
    const satisfactionRate = userFeedback.length > 0 
      ? Math.round((helpfulCount / userFeedback.length) * 100) 
      : 100;
    res.json({
      totalFAQs: faqResult.rows[0].count,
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
    res.json(allFaqs.rows.map((faq, originalIndex) => ({ ...faq, originalIndex }))
      .filter(faq => faq.userId === currentUserId));
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve active knowledge stream.' });
  }
});
router.get('/feedback/all', async (req, res) => {
  try {
    const currentUserId = req.user.userId;
    const result = await query(`SELECT message_id AS "messageId", query, answer, feedback,
                       user_id AS "userId", created_at AS timestamp
                  FROM feedback WHERE user_id = $1 ORDER BY id DESC`, [currentUserId]);
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: 'Failed to retrieve user telemetry logs.' });
  }
});
router.post('/faq/add', async (req, res) => {
  try {
    const question = req.body.question || req.body.newFaq?.question;
    const answer = req.body.answer || req.body.newFaq?.answer;
    const category = req.body.category || req.body.newFaq?.category || "General";
    const currentUserId = req.user.userId;
    if (!question?.trim() || !answer?.trim()) {
      return res.status(400).json({ error: 'Question and Answer fields required.' });
    }
    await query(
      'INSERT INTO faqs (question, answer, category, user_id) VALUES ($1, $2, $3, $4)',
      [question.trim(), answer.trim(), category, currentUserId]
    );
    await faqService.initialize();
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed updating knowledge database.' });
  }
});
router.put('/faq/update/:index', async (req, res) => {
  try {
    const originalIndex = parseInt(req.params.index, 10);
    const { question, answer, category } = req.body;
    const currentUserId = req.user.userId;
    const allFaqs = await query('SELECT id, user_id FROM faqs ORDER BY id');
    const faq = allFaqs.rows[originalIndex];
    if (!faq || faq.user_id !== currentUserId) {
      return res.status(403).json({ error: 'Unauthorized mutation on target resource.' });
    }
    await query(
      'UPDATE faqs SET question = $1, answer = $2, category = $3 WHERE id = $4 AND user_id = $5',
      [question.trim(), answer.trim(), category || 'General', faq.id, currentUserId]
    );
    await faqService.initialize();
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to alter database records.' });
  }
});
router.delete('/faq/delete/:index', async (req, res) => {
  try {
    const originalIndex = parseInt(req.params.index, 10);
    const currentUserId = req.user.userId;
    const allFaqs = await query('SELECT id, user_id FROM faqs ORDER BY id');
    const faq = allFaqs.rows[originalIndex];
    if (!faq || faq.user_id !== currentUserId) {
      return res.status(403).json({ error: 'Unauthorized to evict target element.' });
    }
    await query('DELETE FROM faqs WHERE id = $1 AND user_id = $2', [faq.id, currentUserId]);
    await faqService.initialize();
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed removing element from disk array.' });
  }
});
router.delete('/unanswered/delete/:id', async (req, res) => {
  try {
    const logId = parseInt(req.params.id, 10);
    const currentUserId = req.user.userId;
    const result = await query(
      'DELETE FROM unanswered_questions WHERE id = $1 AND user_id = $2 RETURNING id',
      [logId, currentUserId]
    );
    if (result.rowCount === 0) {
      return res.status(403).json({ error: 'Unauthorized log access.' });
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed removing latent failure records.' });
  }
});
export default router;