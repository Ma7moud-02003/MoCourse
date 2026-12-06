import {
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ExamWriter } from './exam-writer';

// Groq speaks the OpenAI chat-completions shape, so this file is the only place that knows the URL,
// the model name and the key. Everything else in the exam code just asks for JSON text.
const DEFAULT_BASE_URL = 'https://api.groq.com/openai/v1';
const DEFAULT_MODEL = 'llama-3.3-70b-versatile';
const MAX_TOKENS = 4096;

const SYSTEM =
  'أنت مدرس بيكتب أسئلة امتحانات. بترجع JSON صحيح بس، من غير أي كلام حواليه.';

@Injectable()
export class GroqClient implements ExamWriter {
  private get apiKey() {
    return process.env.GROQ_API_KEY ?? '';
  }
  private get baseUrl() {
    return (process.env.GROQ_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  }
  private get model() {
    return process.env.GROQ_EXAM_MODEL || DEFAULT_MODEL;
  }

  // One call to Groq, answered with the model's JSON text. A missing key, a refused call and an
  // empty answer all end as errors the teacher can read; the provider's own words stay in the log.
  async generateJson(prompt: string): Promise<string> {
    if (!this.apiKey) {
      console.error('[exam-ai] GROQ_API_KEY is not set');
      throw new ServiceUnavailableException(
        'توليد الامتحانات مش متظبط على السيرفر دلوقتي',
      );
    }

    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: prompt },
          ],
          temperature: 0.3,
          max_tokens: MAX_TOKENS,
          response_format: { type: 'json_object' },
        }),
      });
    } catch (e) {
      console.error('[exam-ai] could not reach Groq', e);
      throw new ServiceUnavailableException(
        'مش قادر أوصل لخدمة التوليد دلوقتي، جرب تاني',
      );
    }

    if (res.status === 429) {
      const detail = await res.text().catch(() => '');
      console.error(`[exam-ai] Groq rate limit: ${detail.slice(0, 400)}`);
      throw new HttpException(
        'الخدمة مشغولة دلوقتي. جرب تاني بعد شوية',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.error(
        `[exam-ai] Groq answered ${res.status}: ${detail.slice(0, 500)}`,
      );
      throw new ServiceUnavailableException(
        'مش قادر أكتب الامتحان دلوقتي، جرب تاني بعد شوية',
      );
    }

    const body = (await res.json().catch(() => null)) as {
      choices?: { message?: { content?: unknown } }[];
    } | null;
    const text = body?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) {
      console.error('[exam-ai] Groq returned no text');
      throw new ServiceUnavailableException(
        'مش قادر أكتب الامتحان دلوقتي، جرب تاني بعد شوية',
      );
    }
    return text;
  }
}
