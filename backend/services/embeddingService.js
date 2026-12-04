import 'dotenv/config';
import dns from 'node:dns';
import https from 'node:https';

dns.setDefaultResultOrder('ipv4first');

export const EMBEDDING_DIMENSIONS = 768;
const DEFAULT_GEMINI_EMBEDDING_MODEL = 'gemini-embedding-001';
const GEMINI_API_HOST = 'generativelanguage.googleapis.com';
const MAX_BATCH_SIZE = 100;
const REQUEST_TIMEOUT_MS = 30000;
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

const httpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 10,
  autoSelectFamily: true,
  autoSelectFamilyAttemptTimeout: 500
});

export class EmbeddingServiceError extends Error {
  constructor(message, { status = null, code = null, isTransient = false } = {}) {
    super(message);
    this.name = 'EmbeddingServiceError';
    this.status = status;
    this.code = code;
    this.isTransient = isTransient;
  }
}

export const getGeminiApiKey = () => process.env.GEMINI_API_KEY?.trim() || '';

export const getGeminiEmbeddingModel = () => (
  process.env.GEMINI_EMBEDDING_MODEL?.trim() || DEFAULT_GEMINI_EMBEDDING_MODEL
);

export const validateEmbeddingConfiguration = () => {
  if (!getGeminiApiKey()) {
    throw new Error('GEMINI_API_KEY is required to generate Gemini embeddings.');
  }
};

export const cosineSimilarity = (left, right) => {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length === 0 || left.length !== right.length) {
    return -1;
  }
  let dot = 0;
  let normLeft = 0;
  let normRight = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index];
    normLeft += left[index] * left[index];
    normRight += right[index] * right[index];
  }
  const denominator = Math.sqrt(normLeft) * Math.sqrt(normRight);
  return denominator > 0 ? dot / denominator : -1;
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const isTransientNetworkError = error => {
  if (!error) return false;
  if (error instanceof EmbeddingServiceError) return error.isTransient;
  const code = error.code || error.cause?.code;
  if (code && RETRYABLE_ERROR_CODES.has(code)) return true;
  if (error.name === 'AbortError') return true;
  return /timeout|timed out|socket hang up|ECONNRESET|UND_ERR_CONNECT_TIMEOUT/i.test(error.message || '');
};

const postJsonViaHttps = ({ path, apiKey, body, timeoutMs }) => new Promise((resolve, reject) => {
  const serialized = JSON.stringify(body);
  let settled = false;
  const finish = (err, value) => {
    if (settled) return;
    settled = true;
    if (err) reject(err);
    else resolve(value);
  };

  const req = https.request(
    {
      hostname: GEMINI_API_HOST,
      port: 443,
      path,
      method: 'POST',
      agent: httpsAgent,
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(serialized),
        'x-goog-api-key': apiKey
      }
    },
    res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let payload = {};
        try {
          payload = raw ? JSON.parse(raw) : {};
        } catch {
          payload = {};
        }
        finish(null, { status: res.statusCode || 500, payload });
      });
      res.on('error', err => finish(err));
    }
  );

  req.on('timeout', () => {
    req.destroy(new EmbeddingServiceError(
      `Gemini embedding request timed out after ${Math.round(timeoutMs / 1000)} seconds.`,
      { code: 'ETIMEDOUT', isTransient: true }
    ));
  });
  req.on('error', err => finish(err));
  req.write(serialized);
  req.end();
});

const requestGeminiBatchEmbeddings = async (
  texts,
  taskType,
  { timeoutMs = REQUEST_TIMEOUT_MS, retryDelaysMs = DEFAULT_RETRY_DELAYS_MS, transport = postJsonViaHttps } = {}
) => {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new EmbeddingServiceError('GEMINI_API_KEY is required to generate Gemini embeddings.');
  }

  const model = getGeminiEmbeddingModel();
  const path = `/v1beta/models/${encodeURIComponent(model)}:batchEmbedContents`;
  const body = {
    requests: texts.map(text => ({
      model: `models/${model}`,
      content: { parts: [{ text }] },
      taskType,
      outputDimensionality: EMBEDDING_DIMENSIONS
    }))
  };

  const maxAttempts = retryDelaysMs.length + 1;
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const { status, payload } = await transport({ path, apiKey, body, timeoutMs });
      if (status < 200 || status >= 300) {
        const apiMessage = payload?.error?.message || `HTTP ${status}`;
        const isTransient = RETRYABLE_HTTP_STATUSES.has(status);
        throw new EmbeddingServiceError(`Gemini embedding API error: ${apiMessage}`, {
          status,
          isTransient
        });
      }

      const embeddings = payload?.embeddings;
      if (!Array.isArray(embeddings) || embeddings.length !== texts.length) {
        throw new EmbeddingServiceError('Gemini embedding API returned an unexpected response count.');
      }

      return embeddings.map((entry, index) => {
        const values = entry?.values;
        if (!Array.isArray(values) || values.length !== EMBEDDING_DIMENSIONS) {
          throw new EmbeddingServiceError(
            `Unexpected Gemini embedding dimensions at index ${index}: expected ${EMBEDDING_DIMENSIONS}, got ${values?.length ?? 0}.`
          );
        }
        return values;
      });
    } catch (error) {
      lastError = error instanceof EmbeddingServiceError
        ? error
        : new EmbeddingServiceError(error?.message || 'Gemini embedding request failed.', {
          code: error?.code || error?.cause?.code || null,
          isTransient: isTransientNetworkError(error)
        });

      const canRetry = attempt < maxAttempts && lastError.isTransient;
      if (!canRetry) {
        throw lastError;
      }

      const baseDelay = retryDelaysMs[attempt - 1] ?? 500;
      const jitter = baseDelay > 0 ? Math.floor(Math.random() * Math.min(200, baseDelay)) : 0;
      await sleep(baseDelay + jitter);
    }
  }

  throw lastError;
};

export const embedTexts = async (
  texts,
  {
    taskType = 'SEMANTIC_SIMILARITY',
    timeoutMs = REQUEST_TIMEOUT_MS,
    retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
    transport = postJsonViaHttps
  } = {}
) => {
  if (!Array.isArray(texts) || texts.length === 0) return [];

  const results = [];
  for (let start = 0; start < texts.length; start += MAX_BATCH_SIZE) {
    const batch = texts.slice(start, start + MAX_BATCH_SIZE).map(text => String(text ?? ''));
    const vectors = await requestGeminiBatchEmbeddings(batch, taskType, {
      timeoutMs,
      retryDelaysMs,
      transport
    });
    results.push(...vectors);
  }
  return results;
};

export const embedText = async (text, options = {}) => {
  const vectors = await embedTexts([text], options);
  return vectors[0];
};
