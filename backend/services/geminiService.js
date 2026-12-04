import 'dotenv/config';
import dns from 'node:dns';
import { GoogleGenAI } from '@google/genai';
import { getGeminiGenerationConfiguration } from '../config/securityConfig.js';
import { getGeminiApiKey } from './embeddingService.js';

dns.setDefaultResultOrder('ipv4first');

const DEFAULT_RETRY_DELAYS_MS = [500, 1500];
const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const RETRYABLE_ERROR_CODES = new Set([
  'UND_ERR_CONNECT_TIMEOUT',
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ERR_SOCKET_CLOSED'
]);

export class GeminiServiceError extends Error {
  constructor(message, { status = null, code = null, isTransient = false } = {}) {
    super(message);
    this.name = 'GeminiServiceError';
    this.status = status;
    this.code = code;
    this.isTransient = isTransient;
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const extractStatus = error => {
  if (Number.isInteger(error?.status)) return error.status;
  if (Number.isInteger(error?.cause?.status)) return error.cause.status;
  const match = String(error?.message || '').match(/"code"\s*:\s*(\d{3})/);
  return match ? Number.parseInt(match[1], 10) : null;
};

const isTransientError = (error, status) => {
  if (error instanceof GeminiServiceError) return error.isTransient;
  if (status && RETRYABLE_HTTP_STATUSES.has(status)) return true;
  const code = error?.code || error?.cause?.code;
  if (code && RETRYABLE_ERROR_CODES.has(code)) return true;
  if (error?.name === 'AbortError') return true;
  return /timeout|timed out|fetch failed|socket hang up|ECONNRESET|UND_ERR_CONNECT_TIMEOUT/i.test(
    error?.message || ''
  );
};

const extractResponseText = response => {
  if (typeof response?.text === 'string' && response.text.trim()) {
    return response.text.trim();
  }
  const parts = response?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    const joined = parts
      .map(part => (typeof part?.text === 'string' ? part.text : ''))
      .join('')
      .trim();
    if (joined) return joined;
  }
  return '';
};

const sanitizeErrorMessage = error => {
  const raw = String(error?.message || 'Gemini generation request failed.');
  const apiKey = getGeminiApiKey();
  if (apiKey && raw.includes(apiKey)) {
    return raw.split(apiKey).join('[REDACTED]');
  }
  return raw;
};

export class GeminiService {
  constructor({
    clientFactory = null,
    configProvider = getGeminiGenerationConfiguration,
    retryDelaysMs = DEFAULT_RETRY_DELAYS_MS
  } = {}) {
    this.clientFactory = clientFactory;
    this.configProvider = configProvider;
    this.retryDelaysMs = retryDelaysMs;
    this.client = null;
    this.clientApiKey = null;
    this.activeModel = null;
    this.verificationPromise = null;
  }

  getClient() {
    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      throw new GeminiServiceError('GEMINI_API_KEY is required for Gemini answer generation.', {
        status: 500,
        isTransient: false
      });
    }
    if (!this.client || this.clientApiKey !== apiKey) {
      const config = this.configProvider();
      this.client = this.clientFactory
        ? this.clientFactory({ apiKey, timeoutMs: config.timeoutMs })
        : new GoogleGenAI({
            apiKey,
            httpOptions: { timeout: config.timeoutMs }
          });
      this.clientApiKey = apiKey;
    }
    return this.client;
  }

  getCandidateModels() {
    const { model, fallbackModels = [] } = this.configProvider();
    return [...new Set([model, ...fallbackModels].filter(Boolean))];
  }

  getActiveModel() {
    return this.activeModel || this.configProvider().model;
  }

  resetVerification() {
    this.activeModel = null;
    this.verificationPromise = null;
  }

  async callWithRetry(fn) {
    const maxAttempts = this.retryDelaysMs.length + 1;
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await fn();
      } catch (error) {
        const status = extractStatus(error);
        const transient = isTransientError(error, status);
        lastError = error instanceof GeminiServiceError
          ? error
          : new GeminiServiceError(sanitizeErrorMessage(error), {
              status,
              code: error?.code || error?.cause?.code || null,
              isTransient: transient
            });

        if (attempt >= maxAttempts || !lastError.isTransient) {
          throw lastError;
        }
        const baseDelay = this.retryDelaysMs[attempt - 1] ?? 500;
        const jitter = baseDelay > 0 ? Math.floor(Math.random() * Math.min(200, baseDelay)) : 0;
        await sleep(baseDelay + jitter);
      }
    }
    throw lastError;
  }

  async verifyGenerativeModel() {
    if (this.activeModel) return this.activeModel;
    if (this.verificationPromise) return this.verificationPromise;

    this.verificationPromise = (async () => {
      const client = this.getClient();
      const candidates = this.getCandidateModels();
      const configured = candidates[0];
      let lastError = null;

      for (const candidate of candidates) {
        try {
          const probe = await this.callWithRetry(() => client.models.generateContent({
            model: candidate,
            contents: [{ role: 'user', parts: [{ text: 'Reply with OK.' }] }],
            config: {
              temperature: 0,
              maxOutputTokens: 16
            }
          }));
          const probeText = extractResponseText(probe);
          if (!probeText) {
            throw new GeminiServiceError(`Model "${candidate}" returned an empty probe response.`);
          }
          this.activeModel = candidate;
          if (candidate !== configured) {
            console.warn(
              `⚠️ Configured GEMINI_MODEL "${configured}" is unavailable; using verified model "${candidate}".`
            );
          } else {
            console.log(`✅ Verified Gemini generative model: ${candidate}`);
          }
          return candidate;
        } catch (error) {
          lastError = error;
          const status = error?.status ?? extractStatus(error);
          if (status === 404 || status === 400) {
            continue;
          }
          throw error;
        }
      }

      throw lastError || new GeminiServiceError(
        `None of the configured Gemini Flash models are available (${candidates.join(', ')}).`
      );
    })().finally(() => {
      this.verificationPromise = null;
    });

    return this.verificationPromise;
  }

  async generateText({
    systemInstruction,
    contents,
    temperature,
    maxOutputTokens
  }) {
    const config = this.configProvider();
    const model = this.activeModel || await this.verifyGenerativeModel();
    const client = this.getClient();

    const response = await this.callWithRetry(() => client.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction,
        temperature: temperature ?? config.temperature,
        maxOutputTokens: maxOutputTokens ?? config.maxOutputTokens
      }
    }));

    const text = extractResponseText(response);
    if (!text) {
      throw new GeminiServiceError('Gemini generative model returned an empty response.', {
        status: 502,
        isTransient: true
      });
    }
    return { text, model };
  }
}

export const geminiService = new GeminiService();
