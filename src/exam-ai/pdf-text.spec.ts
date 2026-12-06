import { capSource, tidyText } from './pdf-text';

describe('tidyText', () => {
  it('collapses the ragged whitespace a PDF leaves behind', () => {
    expect(tidyText('  سطر   واحد \n\n\n\nسطر  تاني  ')).toBe(
      'سطر واحد\n\nسطر تاني',
    );
  });

  it('drops the control marks a PDF extraction leaves inside the text', () => {
    expect(tidyText('قيمة\u001e\n. وبنعمل')).toBe('قيمة\n. وبنعمل');
  });

  it('keeps Arabic as it is', () => {
    expect(tidyText('الوحدة الأولى: مقدمة في الجبر')).toBe(
      'الوحدة الأولى: مقدمة في الجبر',
    );
  });
});

describe('capSource', () => {
  it('leaves a short lesson whole', () => {
    expect(capSource('درس قصير', 100)).toEqual({
      text: 'درس قصير',
      truncated: false,
    });
  });

  it('cuts a long lesson and says so', () => {
    const result = capSource('ا'.repeat(500), 100);
    expect(result.text.length).toBe(100);
    expect(result.truncated).toBe(true);
  });

  it('takes the limit from the environment when one is set', () => {
    process.env.EXAM_AI_MAX_SOURCE_CHARS = '10';
    expect(capSource('ا'.repeat(50)).truncated).toBe(true);
    delete process.env.EXAM_AI_MAX_SOURCE_CHARS;
  });
});
