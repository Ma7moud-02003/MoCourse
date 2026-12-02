import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateSectionDto } from './update.dto';

const check = (o: any) => validate(plainToInstance(UpdateSectionDto, o));

describe('UpdateSectionDto price fields', () => {
  it('accepts clearing with 0 or null (what the teacher page sends)', async () => {
    expect(await check({ price: 0, discountPrice: 0 })).toHaveLength(0);
    expect(await check({ price: null, discountPrice: null })).toHaveLength(0);
  });
  it('accepts a normal price with discount cleared', async () => {
    expect(await check({ price: 100, discountPrice: 0 })).toHaveLength(0);
  });
  it('still rejects out-of-range prices', async () => {
    expect(await check({ price: 5 })).not.toHaveLength(0);
    expect(await check({ price: 20000 })).not.toHaveLength(0);
    expect(await check({ price: 100, discountPrice: 5 })).not.toHaveLength(0);
  });
});
