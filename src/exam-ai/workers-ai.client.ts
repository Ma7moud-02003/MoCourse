import {
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ExamWriter } from './exam-writer';

// Cloudflare Workers AI speaks the OpenAI chat-completions shape too, so this is the second file
// that knows a provider, and nothing else in the exam code has to change.
// The account id and the token come from the environment; the model is a Cloudflare model name.
const DEFAULT_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const MAX_TOKENS = 4096;

const SYSTEM =
  'أنت مدرس بيكتب أسئلة امتحانات. بترجع JSON صحيح بس، من غير أي كلام حواليه.';

@Injectable()
export class WorkersAiClient implements ExamWriter {
  private get accountId() {
    return (process.env.CLOUDFLARE_ACCOUNT_ID ?? '').trim();
  }
  private get apiToken() {
    return (process.env.CLOUDFLARE_API_TOKEN ?? '').trim();
  }
  private get model() {
    return (process.env.WORKERS_AI_EXAM_MODEL || DEFAULT_MODEL).trim();
  }
  private get baseUrl() {
    return (
      process.env.WORKERS_AI_BASE_URL ||
      `https://api.cloudflare.com/client/v4/accounts/${this.accountId}/ai/v1`
    ).replace(/\/+$/, '');
  }

  // One call to Workers AI, answered with the model's JSON text. A missing account or token, a
  // refused call and an empty answer all end as errors the teacher can read; the provider's own
  // words stay in the log.
  async generateJson(prompt: string): Promise<string> {
    if (!this.accountId || !this.apiToken) {
      console.error(
        '[exam-ai] CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN is not set',
      );
      throw new ServiceUnavailableException(
        'توليد الامتحانات مش متظبط على السيرفر دلوقتي',
      );
    }

    const text = await this.call(prompt, true);
    if (text !== null) return text;

    // Some Workers AI models answer 400 to response_format, so the one retry asks for plain text
    // and the server-side checks still decide whether the answer is usable.
    const plain = await this.call(prompt, false);
    if (plain !== null) return plain;

    console.error('[exam-ai] Workers AI returned no text');
    throw new ServiceUnavailableException(
      'مش قادر أكتب الامتحان دلوقتي، جرب تاني بعد شوية',
    );
  }

  // The model's text, or null when the model refused the JSON-mode shape (the caller retries).
  private async call(
    prompt: string,
    jsonMode: boolean,
  ): Promise<string | null> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        // Give up before Vercel kills the function at 60s: a killed function answers with no CORS
        // headers, so the browser shows a CORS error instead of a readable message.
        signal: AbortSignal.timeout(48000),
        headers: {
          authorization: `Bearer ${this.apiToken}`,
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
          ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
        }),
      });
    } catch (e) {
      console.error('[exam-ai] could not reach Workers AI', e);
      throw new ServiceUnavailableException(
        'مش قادر أوصل لخدمة التوليد دلوقتي، جرب تاني',
      );
    }

    if (res.status === 429) {
      const detail = await res.text().catch(() => '');
      console.error(`[exam-ai] Workers AI rate limit: ${detail.slice(0, 400)}`);
      throw new HttpException(
        'الخدمة مشغولة دلوقتي. جرب تاني بعد شوية',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      // A refused JSON-mode shape is worth one plain retry; anything else is a real failure.
      if (
        jsonMode &&
        res.status === 400 &&
        /response_format|json/i.test(detail)
      ) {
        console.error(
          `[exam-ai] Workers AI refused JSON mode, retrying plainly: ${detail.slice(0, 300)}`,
        );
        return null;
      }
      console.error(
        `[exam-ai] Workers AI answered ${res.status}: ${detail.slice(0, 500)}`,
      );
      throw new ServiceUnavailableException(
        'مش قادر أكتب الامتحان دلوقتي، جرب تاني بعد شوية',
      );
    }

    const body = (await res.json().catch(() => null)) as {
      choices?: { message?: { content?: unknown } }[];
      result?: { response?: unknown };
    } | null;
    const answer =
      body?.choices?.[0]?.message?.content ?? body?.result?.response;
    if (typeof answer !== 'string' || !answer.trim()) {
      if (jsonMode) return null;
      console.error('[exam-ai] Workers AI returned no text');
      throw new ServiceUnavailableException(
        'مش قادر أكتب الامتحان دلوقتي، جرب تاني بعد شوية',
      );
    }
    return answer;
  }
}
