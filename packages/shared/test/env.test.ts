import { describe, expect, it } from 'vitest';
import { parseDotEnv } from '../src/env.ts';

describe('parseDotEnv', () => {
  it('keeps a # inside an unquoted value (the OKX passphrase bug)', () => {
    expect(parseDotEnv('OKX_DEMO_PASSPHRASE=abc#def1')).toEqual({
      OKX_DEMO_PASSPHRASE: 'abc#def1',
    });
    expect(parseDotEnv('P=endswithhash#')).toEqual({ P: 'endswithhash#' });
  });

  it('treats whitespace + # as an inline comment', () => {
    expect(
      parseDotEnv('PAYSTACK_TEST_SECRET_KEY=sk_test_x        # must start with sk_test_'),
    ).toEqual({
      PAYSTACK_TEST_SECRET_KEY: 'sk_test_x',
    });
    expect(parseDotEnv('EMPTY=                      # comment only')).toEqual({ EMPTY: '' });
  });

  it('takes quoted values literally', () => {
    expect(parseDotEnv('A="has # and spaces "  # c')).toEqual({ A: 'has # and spaces ' });
    expect(parseDotEnv("B='x#y'")).toEqual({ B: 'x#y' });
  });

  it('ignores blanks, comments, bad lines; handles CRLF and export', () => {
    expect(parseDotEnv('# c\r\n\r\nexport X=1\r\nnot a line\r\nY = 2\r\n')).toEqual({
      X: '1',
      Y: '2',
    });
  });

  it('last assignment wins', () => {
    expect(parseDotEnv('K=1\nK=2')).toEqual({ K: '2' });
  });
});
