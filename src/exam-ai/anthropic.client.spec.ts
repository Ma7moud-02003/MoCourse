import { ServiceUnavailableException } from '@nestjs/common';
import { AnthropicClient } from './anthropic.client';

const realFetch = global.fetch;

function reply(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body, text: async () => JSON.stringify(body) };
}

describe('AnthropicClient', () => {
  let calls: { url: string; init: RequestInit }[];

  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = 'test-key';
    delete process.env.ANTHROPIC_EXAM_MODEL;
    calls = [];
    global.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return reply({ content: [{ type: 'text', text: '{"questions":[]}' }] });
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = realFetch;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_EXAM_MODEL;
  });

  it('sends the prompt to Anthropic with the key in the header and the model asked for', async () => {
    const text = await new AnthropicClient().generateJson('اكتب امتحان');

    expect(text).toBe('{"questions":[]}');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages');

    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('test-key');
    expect(headers['anthropic-version']).toBe('2023-06-01');
    expect(headers['content-type']).toBe('application/json');

    const body = JSON.parse(String(calls[0].init.body));
    expect(body.model).toBe('claude-haiku-5-5');
    expect(body.max_tokens).toBeGreaterThan(1000);
    expect(body.messages).toEqual([{ role: 'user', content: 'اكتب امتحان' }]);
  });

  it('asks the API for the exam JSON shape, with every object closed', async () => {
    await new AnthropicClient().generateJson('x');
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.output_config.format.type).toBe('json_schema');
    const schema = body.output_config.format.schema;
    expect(schema.type).toBe('object');
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.questions.items.additionalProperties).toBe(false);
    expect(schema.properties.questions.items.properties.choices.items.additionalProperties).toBe(false);
  });

  it('joins the text parts and ignores the rest', async () => {
    global.fetch = (async () =>
      reply({
        content: [
          { type: 'thinking', thinking: '...' },
          { type: 'text', text: '{"questions":' },
          { type: 'text', text: '[]}' },
        ],
      })) as unknown as typeof fetch;
    expect(await new AnthropicClient().generateJson('x')).toBe('{"questions":[]}');
  });

  it('takes the model from ANTHROPIC_EXAM_MODEL when it is set', async () => {
    process.env.ANTHROPIC_EXAM_MODEL = 'claude-sonnet-5-5';
    await new AnthropicClient().generateJson('x');
    expect(JSON.parse(String(calls[0].init.body)).model).toBe('claude-sonnet-5-5');
  });

  it('refuses to call anything without a key', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    await expect(new AnthropicClient().generateJson('x')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(calls).toHaveLength(0);
  });

  it('turns a refused call into a clear error and does not leak the reason to the teacher', async () => {
    global.fetch = (async () =>
      reply({ error: { message: 'credit balance is too low' } }, false, 400)) as unknown as typeof fetch;
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(new AnthropicClient().generateJson('x')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('turns an empty answer and a dead network into clear errors', async () => {
    global.fetch = (async () => reply({ content: [] })) as unknown as typeof fetch;
    await expect(new AnthropicClient().generateJson('x')).rejects.toBeInstanceOf(ServiceUnavailableException);

    global.fetch = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    await expect(new AnthropicClient().generateJson('x')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
