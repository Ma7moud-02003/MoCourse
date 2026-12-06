import { configuredWriter, selectWriter } from './exam-writer';
import type { ExamWriter } from './exam-writer';

const groq: ExamWriter = { generateJson: async () => 'groq' };
const workersAi: ExamWriter = { generateJson: async () => 'workers-ai' };
const writers = { groq, 'workers-ai': workersAi };

describe('configuredWriter', () => {
  it('uses the provider named in EXAM_AI_PROVIDER', () => {
    expect(configuredWriter({ EXAM_AI_PROVIDER: 'workers-ai' })).toBe(
      'workers-ai',
    );
  });

  it('picks Workers AI by itself when only its credentials are on the server', () => {
    expect(
      configuredWriter({
        CLOUDFLARE_ACCOUNT_ID: 'acc',
        CLOUDFLARE_API_TOKEN: 'tok',
      }),
    ).toBe('workers-ai');
  });

  it('falls back to Groq when nothing is configured', () => {
    expect(configuredWriter({})).toBe('groq');
  });
});

describe('selectWriter', () => {
  it('returns the writer for the name, including the way people write Cloudflare', () => {
    expect(selectWriter('groq', writers)).toBe(groq);
    expect(selectWriter('workers-ai', writers)).toBe(workersAi);
    expect(selectWriter('Cloudflare', writers)).toBe(workersAi);
    expect(selectWriter(undefined, writers)).toBe(groq);
  });

  it('gives a writer that fails loudly instead of a missing provider at boot', async () => {
    const spy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const writer = selectWriter('openai', writers);
    await expect(writer.generateJson('x')).rejects.toMatchObject({
      status: 503,
    });
    spy.mockRestore();
  });
});
