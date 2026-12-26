declare module "bun:test" {
  interface Expectation {
    not: Expectation;
    toBe(expected: unknown): void;
    toBeNull(): void;
    toBeUndefined(): void;
    toStartWith(expected: string): void;
    toContain(expected: unknown): void;
    toEqual(expected: unknown): void;
    toHaveLength(expected: number): void;
    toHaveProperty(property: string): void;
    toBeGreaterThan(expected: number): void;
    toBeLessThan(expected: number): void;
    toMatch(expected: RegExp | string): void;
    rejects: {
      toThrow(expected?: string | RegExp): Promise<void>;
    };
  }

  export const describe: (name: string, fn: () => void) => void;
  export const test: (name: string, fn: () => void | Promise<void>) => void;
  export const it: typeof test;
  export const expect: (actual: unknown) => Expectation;
  export const beforeEach: (fn: () => void | Promise<void>) => void;
  export const afterEach: (fn: () => void | Promise<void>) => void;
}
