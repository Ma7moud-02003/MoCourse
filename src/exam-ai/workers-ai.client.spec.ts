import { ServiceUnavailableException } from '@nestjs/common';
import { WorkersAiClient } from './workers-ai.client';

const realFetch = global.fetch;

function reply(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

describe('WorkersAiClient', () => {
  let calls: { url: string; init: RequestInit }[];

  beforeEach(() => {
    process.env.CLOUDFLARE_ACCOUNT_ID = 'acc-123';
    process.env.CLOUDFLARE_API_TOKEN = 'cf-token';
    delete process.env.WORKERS_AI_EXAM_MODEL;
    delete process.env.WORKERS_AI_BASE_URL;
    calls = [];
    global.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return reply({ choices: [{ message: { content: '{"questions":[]}' } }] });
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = realFetch;
    delete process.env.CLOUDFLARE_ACCOUNT_ID;
    delete process.env.CLOUDFLARE_API_TOKEN;
    delete process.env.WORKERS_AI_EXAM_MODEL;
    delete process.env.WORKERS_AI_BASE_URL;
  });

  it('calls the account endpoint with the token and JSON mode', async () => {
    const text = await new WorkersAiClient().generateJson('اكتب امتحان');

    expect(text).toBe('{"questions":[]}');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acc-123/ai/v1/chat/completions',
    );

    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer cf-token');
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.model).toBe('@cf/meta/llama-3.3-70b-instruct-fp8-fast');
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[1]).toEqual({ role: 'user', content: 'اكتب امتحان' });
  });

  it('takes the model and the base URL from the environment', async () => {
    process.env.WORKERS_AI_EXAM_MODEL = '@cf/meta/llama-3.1-8b-instruct';
    process.env.WORKERS_AI_BASE_URL = 'https://example.test/ai/v1/';
    await new WorkersAiClient().generateJson('x');
    expect(JSON.parse(String(calls[0].init.body)).model).toBe(
      '@cf/meta/llama-3.1-8b-instruct',
    );
    expect(calls[0].url).toBe('https://example.test/ai/v1/chat/completions');
  });

  it('refuses to call anything without an account or a token', async () => {
    delete process.env.CLOUDFLARE_API_TOKEN;
    await expect(
      new WorkersAiClient().generateJson('x'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    delete process.env.CLOUDFLARE_ACCOUNT_ID;
    process.env.CLOUDFLARE_API_TOKEN = 'cf-token';
    await expect(
      new WorkersAiClient().generateJson('x'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(calls).toHaveLength(0);
  });

  it('asks again without JSON mode when the model refuses the shape', async () => {
    global.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const body = JSON.parse(String(init.body));
      if (body.response_format) {
        return reply(
          { errors: [{ message: 'response_format is not supported' }] },
          false,
          400,
        );
      }
      return reply({
        choices: [{ message: { content: '{"questions":[1]}' } }],
      });
    }) as unknown as typeof fetch;
    const spy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    const text = await new WorkersAiClient().generateJson('x');

    expect(text).toBe('{"questions":[1]}');
    expect(calls).toHaveLength(2);
    expect(
      JSON.parse(String(calls[1].init.body)).response_format,
    ).toBeUndefined();
    spy.mockRestore();
  });

  it('reads the answer from the native result shape too', async () => {
    global.fetch = (async () =>
      reply({
        result: { response: '{"questions":[]}' },
      })) as unknown as typeof fetch;
    await expect(new WorkersAiClient().generateJson('x')).resolves.toBe(
      '{"questions":[]}',
    );
  });

  it('turns a rate limit into a 429 and a refusal into a clear error', async () => {
    const spy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    global.fetch = (async () =>
      reply({ errors: [] }, false, 429)) as unknown as typeof fetch;
    await expect(new WorkersAiClient().generateJson('x')).rejects.toMatchObject(
      { status: 429 },
    );

    global.fetch = (async () =>
      reply(
        { errors: [{ message: 'invalid token' }] },
        false,
        401,
      )) as unknown as typeof fetch;
    const error = await new WorkersAiClient().generateJson('x').catch((e) => e);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(String(error.message)).not.toContain('invalid token');
    spy.mockRestore();
  });

  it('turns a dead network into a clear error', async () => {
    global.fetch = async () => {
      throw new Error('offline');
    };
    const spy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    await expect(
      new WorkersAiClient().generateJson('x'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    spy.mockRestore();
  });
});
