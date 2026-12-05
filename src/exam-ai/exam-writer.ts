import { ServiceUnavailableException } from '@nestjs/common';

// The one thing the exam writer needs from whichever AI provider is behind it:
// give it a prompt, get JSON text back. Everything else (the prompt, the checks on the
// answer, the limits) lives outside, so changing provider is one new file and one line here.
export interface ExamWriter {
  generateJson(prompt: string): Promise<string>;
}

// The token the service asks for. Nothing in the exam code names a provider directly.
export const EXAM_WRITER = Symbol('EXAM_WRITER');

// Which provider is in use, from EXAM_AI_PROVIDER. Two are wired.
// Anthropic is the default: Google's API terms do not allow a client that under-18 students
// are likely to reach, which this platform is, while Anthropic's terms allow it with extra care.
export type ExamWriterName = 'anthropic' | 'gemini';

// A provider the server was told to use but does not have fails loudly on the first call
// with a message a teacher can read, instead of taking the whole server down at boot.
export function missingWriter(name: string): ExamWriter {
  return {
    generateJson: async () => {
      console.error('EXAM_AI_PROVIDER is set to an unknown provider', name);
      throw new ServiceUnavailableException('توليد الامتحانات مش متظبط على السيرفر دلوقتي');
    },
  };
}

// Pick the writer named in the environment. Anthropic is the default; EXAM_AI_PROVIDER=gemini
// switches it back.
export function selectWriter(name: string | undefined, writers: Record<string, ExamWriter>): ExamWriter {
  const key = (name || 'anthropic').trim().toLowerCase();
  return writers[key] ?? missingWriter(key);
}
