import { cosineSimilarity, embedTexts } from './embeddingService.js';

const MAX_INPUT_CHARS = 30000;
const MAX_SENTENCES = 80;

export class SummarizationService {
  constructor(embedder = embedTexts) {
    this.embedder = embedder;
  }

  splitSentences(messages) {
    const source = [];
    for (const message of messages || []) {
      const content = typeof message.content === 'string' ? message.content.trim() : '';
      if (!content) continue;
      const role = message.role === 'assistant' ? 'Assistant' : 'User';
      const parts = content
        .replace(/\s+/g, ' ')
        .split(/(?<=[.!?])\s+|\n+/)
        .map(part => part.trim())
        .filter(Boolean);
      for (const part of parts) {
        source.push({ text: part.slice(0, 1200), role, originalIndex: source.length });
      }
    }
    return source.slice(-MAX_SENTENCES);
  }

  truncateConversation(messages) {
    const selected = [];
    let chars = 0;
    for (const message of [...(messages || [])].reverse()) {
      const content = typeof message.content === 'string' ? message.content.trim() : '';
      if (!content) continue;
      if (chars + content.length > MAX_INPUT_CHARS) break;
      selected.unshift({ ...message, content });
      chars += content.length;
    }
    return selected;
  }

  computeCentroid(vectors) {
    const dims = vectors[0]?.length || 0;
    const centroid = new Array(dims).fill(0);
    for (const vector of vectors) {
      for (let i = 0; i < dims; i += 1) {
        centroid[i] += vector[i];
      }
    }
    for (let i = 0; i < dims; i += 1) {
      centroid[i] /= vectors.length;
    }
    return centroid;
  }

  cleanBullet(text) {
    return text
      .replace(/^(assistant|user)\s*[:-]\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[.]+$/, '');
  }

  async summarizeMessages(messages) {
    const selectedMessages = this.truncateConversation(messages);
    const sentences = this.splitSentences(selectedMessages);
    if (sentences.length === 0) {
      return {
        summary: 'This conversation contains no messages to summarize.',
        mainTopic: null,
        discussionPoints: [],
        decisions: [],
        actionItems: [],
        unresolvedQuestions: [],
        method: 'local-extractive',
        truncated: selectedMessages.length !== (messages || []).filter(message => message?.content?.trim()).length
      };
    }

    const vectors = await this.embedder(
      sentences.map(sentence => sentence.text),
      { taskType: 'SEMANTIC_SIMILARITY' }
    );
    const centroid = this.computeCentroid(vectors);

    const ranked = sentences.map((sentence, index) => {
      const score = cosineSimilarity(vectors[index], centroid);
      return { ...sentence, score: Number.isFinite(score) ? score : 0 };
    }).sort((a, b) => b.score - a.score);

    const discussionCount = Math.min(5, sentences.length);
    const discussion = ranked
      .slice(0, discussionCount)
      .sort((a, b) => a.originalIndex - b.originalIndex)
      .map(item => this.cleanBullet(item.text))
      .filter(Boolean);

    const decisions = sentences
      .filter(item => /\b(decided|decision|we chose|agreed|confirmed|conclude|concluded|final answer|will use)\b/i.test(item.text))
      .map(item => this.cleanBullet(item.text))
      .filter(Boolean)
      .slice(0, 5);

    const actionItems = sentences
      .filter(item => /\b(next step|action item|todo|to-do|need to|needs to|please|should|must|follow up|will do|let's|we will|can you)\b/i.test(item.text))
      .map(item => this.cleanBullet(item.text))
      .filter((text, index, items) => items.indexOf(text) === index)
      .slice(0, 5);

    const unresolvedQuestions = sentences
      .filter(item => item.text.includes('?') || /\b(unresolved|still unclear|not sure|unknown|pending|needs clarification|couldn't|cannot confirm)\b/i.test(item.text))
      .map(item => this.cleanBullet(item.text))
      .filter((text, index, items) => items.indexOf(text) === index)
      .slice(0, 5);

    const mainTopic = discussion[0] || this.cleanBullet(ranked[0].text);
    const lines = [
      'Conversation Summary',
      '',
      `Main topic: ${mainTopic}`,
      '',
      'Important discussion points:',
      ...(discussion.length ? discussion.map(item => `- ${item}`) : ['- No additional discussion points were identified.'])
    ];
    if (decisions.length) lines.push('', 'Decisions:', ...decisions.map(item => `- ${item}`));
    if (actionItems.length) lines.push('', 'Action items / next steps:', ...actionItems.map(item => `- ${item}`));
    if (unresolvedQuestions.length) lines.push('', 'Unresolved questions:', ...unresolvedQuestions.map(item => `- ${item}`));

    return {
      summary: lines.join('\n'),
      mainTopic,
      discussionPoints: discussion,
      decisions,
      actionItems,
      unresolvedQuestions,
      method: 'local-extractive',
      truncated: selectedMessages.length !== (messages || []).filter(message => message?.content?.trim()).length
    };
  }
}

export const summarizationService = new SummarizationService();
