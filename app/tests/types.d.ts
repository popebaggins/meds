interface TestD1Statement {
  bind(...values: unknown[]): TestD1Statement;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

declare module "cloudflare:test" {
  export const env: {
    DB: {
      prepare(query: string): TestD1Statement;
      batch(statements: TestD1Statement[]): Promise<unknown>;
      exec(query: string): Promise<unknown>;
    };
  };
}

declare module "*?raw" {
  const content: string;
  export default content;
}
