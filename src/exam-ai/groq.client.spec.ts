import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import { GroqClient } from './groq.client';
import { ExamWriterTimeout } from './exam-writer';

const realFetch = global.fetch;

function reply(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

describe('GroqClient', () => {
  let calls: { url: string; init: RequestInit }[];

  beforeEach(() => {
    process.env.GROQ_API_KEY = 'test-key';
    delete process.env.GROQ_EXAM_MODEL;
    delete process.env.GROQ_BASE_URL;
    calls = [];
    global.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return reply({ choices: [{ message: { content: '{"questions":[]}' } }] });
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = realFetch;
    delete process.env.GROQ_API_KEY;
    delete process.env.GROQ_EXAM_MODEL;
    delete process.env.GROQ_BASE_URL;
  });

  it('calls Groq on its OpenAI-compatible endpoint with the key and JSON mode', async () => {
    const text = await new GroqClient().generateJson('اكتب امتحان');

    expect(text).toBe('{"questions":[]}');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      'https://api.groq.com/openai/v1/chat/completions',
    );

    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer test-key');
    expect(headers['content-type']).toBe('application/json');

    const body = JSON.parse(String(calls[0].init.body));
    expect(body.model).toBe('llama-3.3-70b-versatile');
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[1]).toEqual({ role: 'user', content: 'اكتب امتحان' });
  });

  it('takes the model and the base URL from the environment', async () => {
    process.env.GROQ_EXAM_MODEL = 'llama-3.1-8b-instant';
    process.env.GROQ_BASE_URL = 'https://example.test/openai/v1/';
    await new GroqClient().generateJson('x');
    expect(JSON.parse(String(calls[0].init.body)).model).toBe(
      'llama-3.1-8b-instant',
    );
    expect(calls[0].url).toBe(
      'https://example.test/openai/v1/chat/completions',
    );
  });

  it('refuses to call anything without a key', async () => {
    delete process.env.GROQ_API_KEY;
    await expect(new GroqClient().generateJson('x')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(calls).toHaveLength(0);
  });

  it('turns a rate limit into a 429 the teacher can read', async () => {
    global.fetch = (async () =>
      reply({ error: 'rate limit' }, false, 429)) as unknown as typeof fetch;
    const spy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    await expect(new GroqClient().generateJson('x')).rejects.toMatchObject({
      status: 429,
    });
    spy.mockRestore();
  });

  it('turns a refused call into a clear error without leaking the provider text', async () => {
    global.fetch = (async () =>
      reply(
        { error: { message: 'invalid api key' } },
        false,
        401,
      )) as unknown as typeof fetch;
    const spy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const error = await new GroqClient().generateJson('x').catch((e) => e);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(String(error.message)).not.toContain('invalid api key');
    spy.mockRestore();
  });

  it('turns an empty answer and a dead network into clear errors', async () => {
    global.fetch = (async () =>
      reply({ choices: [] })) as unknown as typeof fetch;
    await expect(new GroqClient().generateJson('x')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    global.fetch = async () => {
      throw new Error('offline');
    };
    await expect(new GroqClient().generateJson('x')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
  it('gives up on its own deadline and reports that the model ran out of time', async () => {
    global.fetch = (async (_url: string, init: RequestInit) => {
      expect(init.signal).toBeInstanceOf(AbortSignal);
      const e = new Error('The operation was aborted due to timeout');
      e.name = 'TimeoutError';
      throw e;
    }) as unknown as typeof fetch;
    const spy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    await expect(new GroqClient().generateJson('x')).rejects.toBeInstanceOf(
      ExamWriterTimeout,
    );
    spy.mockRestore();
  });
});
