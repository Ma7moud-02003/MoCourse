import { QuizShowResultImmediatelyTrue1764000000024 } from './1764000000024-QuizShowResultImmediatelyTrue';

describe('QuizShowResultImmediatelyTrue migration', () => {
  const m = new QuizShowResultImmediatelyTrue1764000000024();

  it('turns the result switch on for every exam that is not already on', async () => {
    const query = jest.fn(async () => []);
    await m.up({ query } as any);
    expect(query).toHaveBeenCalledTimes(1);
    const sql = query.mock.calls[0][0] as string;
    expect(sql).toContain('UPDATE "quiz_entity" SET "showResultImmediately" = true');
    expect(sql).toContain('IS DISTINCT FROM true');
  });

  it('down changes nothing', async () => {
    const query = jest.fn(async () => []);
    await m.down({ query } as any);
    expect(query).not.toHaveBeenCalled();
  });
});
