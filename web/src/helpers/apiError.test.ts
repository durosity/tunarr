import { AxiosError, AxiosHeaders } from 'axios';
import { describe, expect, test } from 'vitest';
import { getApiErrorMessage } from './apiError.ts';

const responseError = (data: unknown) =>
  new AxiosError(
    'Request failed with status code 400',
    'ERR_BAD_REQUEST',
    {
      headers: new AxiosHeaders(),
    },
    undefined,
    {
      data,
      status: 400,
      statusText: 'Bad Request',
      headers: {},
      config: { headers: new AxiosHeaders() },
    },
  );

describe('getApiErrorMessage', () => {
  test('returns the error field some routes use for a refusal', () => {
    expect(
      getApiErrorMessage(
        responseError({ error: 'This channel is showing its alternate "Christmas"' }),
      ),
    ).toBe('This channel is showing its alternate "Christmas"');
  });

  test('ignores a blank error field', () => {
    expect(getApiErrorMessage(responseError({ error: '  ' }))).toBeUndefined();
  });

  test('returns a plain string body', () => {
    const message =
      'Slot 0 references playlist abc, which has no content to schedule';
    expect(getApiErrorMessage(responseError(message))).toBe(message);
  });

  test('returns a message field from an object body', () => {
    expect(getApiErrorMessage(responseError({ message: 'Bad slot' }))).toBe(
      'Bad slot',
    );
  });

  test('ignores an empty body', () => {
    expect(getApiErrorMessage(responseError(''))).toBeUndefined();
  });

  test('ignores errors that did not come from the API client', () => {
    expect(getApiErrorMessage(new Error('boom'))).toBeUndefined();
    expect(getApiErrorMessage('boom')).toBeUndefined();
  });
});
