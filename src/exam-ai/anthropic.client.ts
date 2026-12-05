import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { EXAM_JSON_SCHEMA } from './exam-ai.prompt';
import { ExamWriter } from './exam-writer';

// Anthropic's structured output wants every object to say it is closed; the shared schema is
// written for the prompt in general, so this makes a closed copy for this provider only.
function closeObjects(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(closeObjects);
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      out[key] = closeObjects(value);
    }
    if (out['type'] === 'object') out['additionalProperties'] = false;
    return out;
  }
  return node;
}

// The Anthropic implementation of the exam writer. Only this file knows Anthropic's URL,
// headers and request shape; the service above it knows none of that.
@Injectable()
export class AnthropicClient implements ExamWriter {
  private readonly model = process.env.ANTHROPIC_EXAM_MODEL || 'claude-haiku-5-5';

  async generateJson(prompt: string): Promise<string> {
    const key = (process.env.ANTHROPIC_API_KEY || '').trim();
    if (!key) {
      throw new ServiceUnavailableException('توليد الامتحانات مش متظبط على السيرفر دلوقتي');
    }

    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 45_000);

    let res: Response;
    try {
      res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
        },
        signal: stop.signal,
        body: JSON.stringify({
          model: this.model,
          max_tokens: 8000,
          messages: [{ role: 'user', content: prompt }],
          // The same JSON shape the prompt asks for, enforced by the API instead of hoped for.
          output_config: {
            format: { type: 'json_schema', schema: closeObjects(EXAM_JSON_SCHEMA) },
          },
        }),
      });
    } catch {
      throw new ServiceUnavailableException('مقدرناش نوصل لخدمة توليد الامتحانات. جرب تاني بعد شوية');
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      // The body can name the reason (quota, bad key). It never holds the key, and it is useful
      // in the server log; the teacher gets a plain Arabic sentence instead.
      const detail = await res.text().catch(() => '');
      console.error('anthropic failed', res.status, detail.slice(0, 300));
      throw new ServiceUnavailableException('مقدرناش نولّد الامتحان دلوقتي. جرب تاني بعد شوية');
    }

    const data = (await res.json().catch(() => null)) as {
      content?: { type?: string; text?: string }[];
    } | null;

    const text = (data?.content ?? [])
      .filter((part) => part?.type === 'text')
      .map((part) => part.text ?? '')
      .join('')
      .trim();

    if (!text) throw new ServiceUnavailableException('مقدرناش نولّد الامتحان دلوقتي. جرب تاني بعد شوية');
    return text;
  }
}
