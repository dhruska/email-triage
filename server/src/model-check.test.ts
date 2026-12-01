import { describe, expect, it } from 'vitest';
import { checkModel, SAMPLES } from './model-check.js';
import { OLLAMA_TEST_URL, testModelClient, useFakeOllama } from './test/ollama.js';

function run(
  readServerConfig: () => Promise<string | null> = async () => null,
  model = 'qwen3.6:35b',
) {
  const lines: string[] = [];
  const done = checkModel({
    client: testModelClient(),
    model,
    url: OLLAMA_TEST_URL,
    log: (line) => lines.push(line),
    readServerConfig,
  });
  return { lines, done };
}

describe('model:check', () => {
  it('confirms the model and sorts the made-up emails', async () => {
    useFakeOllama();
    const { lines, done } = run(async () => '{"disable_ollama_cloud": true}');
    await done;
    expect(lines).toEqual([
      `Checking Ollama at ${OLLAMA_TEST_URL} with the model qwen3.6:35b…`,
      '✓ qwen3.6:35b is downloaded and runs on this Mac (35B, Q4_K_M).',
      '✓ Ollama’s cloud features are turned off.',
      'Sorting three made-up emails:',
      ...SAMPLES.map(
        ({ expected, email }) =>
          `  ✓ “${email.subject}”: ${expected} (${expected === 'recruiter' ? 92 : expected === 'needs_you' ? 88 : 85}% sure, 1.3s)`,
      ),
      'The local model is ready.',
    ]);
  });

  it('suggests turning Ollama’s cloud features off', async () => {
    useFakeOllama();
    const { lines, done } = run();
    await done;
    expect(lines[2]).toMatch(/cloud features are on.*docs\/self-hosting\.md/);
  });

  it('fails when the model sorts the samples wrongly', async () => {
    const fake = useFakeOllama();
    fake.answers.set('Field trip', { category: 'fyi', confidence: 0.9 });
    const { lines, done } = run();
    await expect(done).rejects.toThrow(/sorted 2 of 3/);
    expect(lines).toContain(
      '  ✗ “Field trip form due Friday”: fyi (90% sure, 1.3s); expected needs_you',
    );
  });

  it('stops at a missing model with the command to download it', async () => {
    useFakeOllama();
    await expect(run(undefined, 'qwen3:8b').done).rejects.toThrow(/ollama pull qwen3:8b/);
  });
});
