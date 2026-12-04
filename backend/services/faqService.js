import { query as dbQuery } from '../db.js';
import { cosineSimilarity, embedTexts, validateEmbeddingConfiguration } from './embeddingService.js';
import { geminiService } from './geminiService.js';
import { buildFaqRagPrompt } from './ragContextService.js';

const DEFAULT_FAQ_RETRIEVAL_LIMIT = 3;

export class FaqService {
  constructor(embedder = embedTexts, generator = geminiService) {
    this.embedder = embedder;
    this.generator = generator;
    this.faqs = [];
    this.faqEmbeddings = [];
  }
  async initialize() {
    validateEmbeddingConfiguration();
    const result = await dbQuery('SELECT question, answer, category FROM faqs ORDER BY id');
    await this.reloadFromRows(result.rows);
  }
  async prepareReload(faqRows) {
    const nextFaqs = [...faqRows];
    let nextEmbeddings = [];
    if (nextFaqs.length > 0) {
      const questions = nextFaqs.map(faq => faq.question);
      nextEmbeddings = await this.embedder(questions, { taskType: 'SEMANTIC_SIMILARITY' });
    } else {
      console.warn('⚠️ FAQ knowledge base is empty.');
    }
    return { nextFaqs, nextEmbeddings };
  }
  activateReload(snapshot) {
    this.faqs = snapshot.nextFaqs;
    this.faqEmbeddings = snapshot.nextEmbeddings || [];
    if (snapshot.nextFaqs.length > 0) {
      console.log(`✅ Cached Gemini embeddings for ${snapshot.nextFaqs.length} FAQ questions.`);
    }
  }
  async reloadFromRows(faqRows) {
    const snapshot = await this.prepareReload(faqRows);
    this.activateReload(snapshot);
  }
  similarity(vectorA, vectorB) {
    return cosineSimilarity(vectorA, vectorB);
  }
  async retrieveRelevantFaqs(queryText, limit = DEFAULT_FAQ_RETRIEVAL_LIMIT) {
    if (this.faqs.length === 0 || !this.faqEmbeddings?.length || !queryText?.trim()) {
      return [];
    }
    const [queryEmbedding] = await this.embedder([queryText], { taskType: 'SEMANTIC_SIMILARITY' });
    const scored = [];
    for (let i = 0; i < this.faqEmbeddings.length; i += 1) {
      const rawScore = cosineSimilarity(queryEmbedding, this.faqEmbeddings[i]);
      const confidence = Math.round(Math.max(0, rawScore) * 100);
      scored.push({
        question: this.faqs[i].question,
        answer: this.faqs[i].answer,
        category: this.faqs[i].category || 'General',
        confidence
      });
    }
    scored.sort((a, b) => b.confidence - a.confidence);
    return scored.slice(0, limit);
  }
  async matchQuestion(userQuery, userId, threshold = 70, options = {}) {
    const { history = [], useGeneration = true } = options;
    const cleanQuery = userQuery.toLowerCase().trim()
      .replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?]/g, '')
      .replace(/\s+/g, ' ');
    const greetingPattern = /^(h+i+|h+e+y+|hello+|hola+|bonjour+|namaste+|yo+)( there)?$/;
    const farewellPattern = /^(b+y+e+|goodbye+|see you|take care)( again)?$/;
    const generalResponses = {
      'good morning': 'Good morning! How can I help you today?',
      'good afternoon': 'Good afternoon! How can I help you today?',
      'good evening': 'Good evening! How can I help you today?',
      'good night': 'Good night! Have a great day ahead.',
      'welcome': 'Thank you! I am ready to help you.',
      'welcome back': 'Welcome back! What would you like to explore today?',
      'how are you': "I'm doing well and ready to help. What would you like to know?",
      'how is it going': "It is going well. What can I help you with?",
      'how is your day': 'My day is going well because I get to help you.',
      'what are you': 'I am an AI FAQ assistant that answers questions from the application knowledge base.',
      'what is your name': 'I am the AI FAQ Assistant. You can ask me about the application and its features.',
      'who are you': 'I am the AI FAQ Assistant, here to help you find clear answers.',
      'what can you do': 'I can answer FAQ questions, explain application features, and help you explore the knowledge base.',
      'how can you help me': 'Ask me about the chatbot, technology, settings, conversations, or any topic in the FAQ knowledge base.',
      'help': 'You can ask a question, choose a quick question, use voice input, or explore the Admin Panel.',
      'i need help': 'Of course. Tell me what you are trying to do, and I will help you find the right answer.',
      'can you help me': 'Absolutely. Ask me a question about the application or choose one of the quick questions.',
      'can you explain': 'Sure. Tell me which feature or topic you would like me to explain.',
      'can you answer questions': 'Yes. I can answer questions covered by the application FAQ knowledge base.',
      'do you remember me': 'I can use this conversation while it is open, and your chat history is kept in your browser.',
      'are you online': 'I am running locally with the application and ready to answer your questions.',
      'nice': 'Thank you! I am glad that helped.',
      'great': 'Thanks! Feel free to ask another question.',
      'awesome': 'That is great to hear! What would you like to ask next?',
      'cool': 'Glad you think so. Ask me anything else.',
      'interesting': 'I am glad you found that interesting. Would you like to explore another topic?',
      'okay': 'Sounds good. I am ready whenever you are.',
      'ok': 'Sounds good. I am ready whenever you are.',
      'sure': 'Great. Go ahead with your question.',
      'maybe': 'That is okay. Take your time and ask whenever you are ready.',
      'yes': 'Great! What would you like to explore next?',
      'no': 'No problem. You can ask me something else whenever you are ready.',
      'what is this app': 'This is an AI-powered FAQ chatbot that uses semantic matching to find relevant answers.',
      'tell me something interesting': 'Semantic search looks at the meaning of words and sentences, not just exact keywords.',
      'are you human': 'I am software, not a human, but I am here to provide useful and friendly answers.',
      'do you have feelings': 'I do not have feelings, but I can communicate in a friendly and helpful way.',
      'do you sleep': 'I do not need to sleep. I am available whenever the application is running.',
      'what is your purpose': 'My purpose is to help users find clear answers and explore the application knowledge base.',
      'start over': 'No problem. You can select New Discussion in the sidebar to start a fresh conversation.',
      'repeat that': 'Of course. Please tell me which answer you would like me to repeat.',
      'that is helpful': 'I am glad it was helpful. Feel free to ask a follow-up question.',
      'that did not help': 'Thanks for letting me know. Please rephrase your question or try a more specific example.',
      'thanks': "You're welcome! Let me know if you have another question.",
      'thank you': "You're welcome! Let me know if you have another question."
    };
    if (greetingPattern.test(cleanQuery)) {
      return {
        answer: "Hello! I am your AI FAQ assistant. How can I help you with our documentation, uploaded PDFs, or system features today?",
        confidence: 100,
        matched: true,
        category: "General",
        sources: []
      };
    }
    if (farewellPattern.test(cleanQuery)) {
      return { answer: 'Goodbye! See you again.', confidence: 100, matched: true, category: 'General', sources: [] };
    }
    if (generalResponses[cleanQuery]) {
      return { answer: generalResponses[cleanQuery], confidence: 100, matched: true, category: 'General', sources: [] };
    }

    const candidates = await this.retrieveRelevantFaqs(userQuery, DEFAULT_FAQ_RETRIEVAL_LIMIT);
    let relevantFaqs = candidates.filter(faq => faq.confidence > threshold);
    const topMatch = candidates[0] || null;
    const directMatch = relevantFaqs.length > 0;

    // For conversational follow-ups (e.g. "Explain that more", "Simplify it"), check the prior user question for FAQ grounding.
    if (!directMatch && Array.isArray(history) && history.length > 0) {
      const priorUserTurn = [...history].reverse().find(
        item => (item?.role === 'user' || item?.sender === 'user')
          && typeof (item?.content ?? item?.text) === 'string'
      );
      const priorText = priorUserTurn?.content ?? priorUserTurn?.text;
      if (priorText && priorText.trim() !== userQuery.trim()) {
        const priorCandidates = await this.retrieveRelevantFaqs(priorText, DEFAULT_FAQ_RETRIEVAL_LIMIT);
        relevantFaqs = priorCandidates.filter(faq => faq.confidence > threshold);
      }
    }

    const hasRelevantFaq = relevantFaqs.length > 0;

    if (this.faqs.length === 0 && !useGeneration) {
      await this.logUnansweredQuestion(userQuery, 0, userId);
      return {
        answer: "I'm still organizing my knowledge base. Please try again shortly.",
        confidence: 0,
        matched: false,
        sources: []
      };
    }

    if (useGeneration && this.generator) {
      try {
        const prompt = buildFaqRagPrompt({
          question: userQuery,
          retrievedFaqs: relevantFaqs,
          hasRelevantFaq,
          history
        });
        const generated = await this.generator.generateText(prompt);
        if (!hasRelevantFaq && history.length === 0) {
          await this.logUnansweredQuestion(userQuery, topMatch?.confidence || 0, userId);
        }
        return {
          answer: generated.text,
          confidence: hasRelevantFaq ? relevantFaqs[0].confidence : (topMatch?.confidence || 0),
          matched: hasRelevantFaq,
          category: hasRelevantFaq ? (relevantFaqs[0].category || 'General') : 'AI Assistant',
          sources: hasRelevantFaq
            ? relevantFaqs.map(faq => ({
                type: 'faq',
                question: faq.question,
                category: faq.category,
                confidence: faq.confidence
              }))
            : [],
          model: generated.model
        };
      } catch (error) {
        console.error('Gemini FAQ generation failed, using safe fallback:', error?.message || error);
      }
    }

    if (directMatch && topMatch) {
      return {
        answer: topMatch.answer,
        confidence: topMatch.confidence,
        matched: true,
        category: topMatch.category || "General",
        sources: relevantFaqs.map(faq => ({
          type: 'faq',
          question: faq.question,
          category: faq.category,
          confidence: faq.confidence
        }))
      };
    }

    await this.logUnansweredQuestion(userQuery, topMatch?.confidence || 0, userId);
    return {
      answer: "I couldn't find an exact match for your question in our system. I have logged this inquiry for our team to look into!",
      confidence: topMatch?.confidence || 0,
      matched: false,
      category: "None",
      sources: []
    };
  }
  async logUnansweredQuestion(userQuery, score, userId) {
    await dbQuery(
      'INSERT INTO unanswered_questions (query, detected_confidence, user_id) VALUES ($1, $2, $3)',
      [userQuery, score, userId || null]
    );
  }
  async saveFeedback(messageId, userQuery, answer, feedbackType, userId) {
    const normalizedMessageId = messageId || null;
    const normalizedUserId = userId || null;
    if (normalizedMessageId && normalizedUserId) {
      const updated = await dbQuery(
        `UPDATE feedback
         SET query = $1, answer = $2, feedback = $3, created_at = NOW()
         WHERE message_id = $4 AND user_id = $5
         RETURNING id`,
        [userQuery, answer, feedbackType, normalizedMessageId, normalizedUserId]
      );
      if (updated.rowCount > 0) return { success: true, updated: true };
    }
    await dbQuery(
      'INSERT INTO feedback (message_id, query, answer, feedback, user_id) VALUES ($1, $2, $3, $4, $5)',
      [normalizedMessageId, userQuery, answer, feedbackType, normalizedUserId]
    );
    return { success: true };
  }
  async getSuggestedQuestions() {
    const shuffled = [...this.faqs].sort(() => 0.5 - Math.random());
    return shuffled.slice(0, 4).map(faq => faq.question);
  }
}
export const faqService = new FaqService();