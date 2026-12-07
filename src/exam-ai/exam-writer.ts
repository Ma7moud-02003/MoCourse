import { ServiceUnavailableException } from '@nestjs/common';

// The one thing the exam writer needs from whichever AI provider is behind it:
// give it a prompt, get JSON text back. Everything else (the prompt, the checks on the
// answer, the limits) lives outside, so changing provider is one new file and one line here.
export interface ExamWriter {
  generateJson(prompt: string): Promise<string>;
}

// A call the provider did not answer in time. The server gives up before the function's own
// limit, so the teacher gets a sentence he can act on instead of a dead request.
export class ExamWriterTimeout extends Error {
  constructor() {
    super('the exam writer did not answer in time');
    this.name = 'ExamWriterTimeout';
  }
}

// The token the service asks for. Nothing in the exam code names a provider directly.
export const EXAM_WRITER = Symbol('EXAM_WRITER');

// Which provider is in use, from EXAM_AI_PROVIDER, or from whichever credentials are present.
// Both are free tiers that allow an app under-18 students are likely to reach: Groq (1000 calls
// a day, then 100 a day from 14 Dec) and Cloudflare Workers AI (10,000 Neurons a day).
// Google's terms do not, so Gemini is not an option here.
export type ExamWriterName = 'groq' | 'workers-ai';

// A provider the server was told to use but does not have fails loudly on the first call
// with a message a teacher can read, instead of taking the whole server down at boot.
export function missingWriter(name: string): ExamWriter {
  return {
    generateJson: async () => {
      console.error('EXAM_AI_PROVIDER is set to an unknown provider', name);
      throw new ServiceUnavailableException(
        'توليد الامتحانات مش متظبط على السيرفر دلوقتي',
      );
    },
  };
}

// The provider to use: EXAM_AI_PROVIDER if it is set, otherwise whichever set of credentials
// exists, so the server works with only one provider's secrets on it. Groq is the fallback name.
export function configuredWriter(env: NodeJS.ProcessEnv = process.env): string {
  const named = (env.EXAM_AI_PROVIDER ?? '').trim().toLowerCase();
  if (named) return named;
  if (
    (env.CLOUDFLARE_ACCOUNT_ID ?? '').trim() &&
    (env.CLOUDFLARE_API_TOKEN ?? '').trim()
  ) {
    return 'workers-ai';
  }
  return 'groq';
}

// Pick the writer named in the environment. Groq is the default.
export function selectWriter(
  name: string | undefined,
  writers: Record<string, ExamWriter>,
): ExamWriter {
  const raw = (name || 'groq').trim().toLowerCase();
  // Cloudflare is what people call it; the key is the provider name used everywhere else.
  const key = raw === 'cloudflare' || raw === 'workers_ai' ? 'workers-ai' : raw;
  return writers[key] ?? missingWriter(key);
}
