import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { EXAM_JSON_SCHEMA } from './exam-ai.prompt';
import { ExamWriter } from './exam-writer';

// The one place that talks to Google. The key is an environment variable on the server
// (GEMINI_API_KEY on Vercel); it is never in the code, the database or the browser.
// Nothing outside this file knows the provider's name, its URL or its request shape.
@Injectable()
export class GeminiClient implements ExamWriter {
  private readonly model = process.env.GEMINI_EXAM_MODEL || 'gemini-3.5-flash-lite';

  async generateJson(prompt: string): Promise<string> {
    const key = (process.env.GEMINI_API_KEY || '').trim();
    if (!key) {
      throw new ServiceUnavailableException('توليد الامتحانات مش متظبط على السيرفر دلوقتي');
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent`;
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 45_000);

    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        signal: stop.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.7,
            responseMimeType: 'application/json',
            responseSchema: EXAM_JSON_SCHEMA,
          },
        }),
      });
    } catch {
      throw new ServiceUnavailableException('مقدرناش نوصل لخدمة توليد الامتحانات. جرب تاني بعد شوية');
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      // The body can name the reason (quota, bad key). It is not sent to the teacher and
      // it never contains the key, but it is useful in the server log.
      const detail = await res.text().catch(() => '');
      console.error('gemini failed', res.status, detail.slice(0, 300));
      throw new ServiceUnavailableException('مقدرناش نولّد الامتحان دلوقتي. جرب تاني بعد شوية');
    }

    const data = (await res.json().catch(() => null)) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    } | null;

    const text = (data?.candidates?.[0]?.content?.parts ?? [])
      .map((p) => p?.text ?? '')
      .join('')
      .trim();

    if (!text) throw new ServiceUnavailableException('مقدرناش نولّد الامتحان دلوقتي. جرب تاني بعد شوية');
    return text;
  }
}
