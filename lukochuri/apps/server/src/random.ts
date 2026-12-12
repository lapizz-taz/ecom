import { CODE_ALPHABET, CODE_LENGTH } from './protocol';

/** Random hex from the platform's cryptographic random source (Workers and Node alike). */
export function randomHex(bytes: number): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** A 5-letter room code. 23 letters: the modulo bias (256 % 23) is removed by rejection. */
export function randomCode(): string {
  let code = '';
  while (code.length < CODE_LENGTH) {
    const [x] = crypto.getRandomValues(new Uint8Array(1)) as unknown as [number];
    if (x < 253) code += CODE_ALPHABET[x % CODE_ALPHABET.length];
  }
  return code;
}
