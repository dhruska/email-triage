import { afterEach, describe, expect, it } from 'vitest';
import { checkModel, chosenModel } from './model-check.js';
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

describe('the model model:check tries', () => {
  const saved = process.env.OLLAMA_MODEL;
  afterEach(() => {
    if (saved === undefined) delete process.env.OLLAMA_MODEL;
    else process.env.OLLAMA_MODEL = saved;
  });

  it('is OLLAMA_MODEL from .env, unless --model names another', () => {
    process.env.OLLAMA_MODEL = 'qwen3:8b';
    expect(chosenModel([])).toBe('qwen3:8b');
    expect(chosenModel(['--model', 'hermes4:14b'])).toBe('hermes4:14b');
    expect(() => chosenModel(['--model'])).toThrow(/Give a model name/);
  });
});

describe('model:check', () => {
  it('confirms the model and sorts the made-up emails', async () => {
    useFakeOllama();
    const { lines, done } = run(async () => '{"disable_ollama_cloud": true}');
    await done;
    expect(lines).toEqual([
      `Checking Ollama at ${OLLAMA_TEST_URL} with the model qwen3.6:35b…`,
      '✓ qwen3.6:35b is downloaded and runs on this Mac (35B, Q4_K_M).',
      '✓ Ollama’s cloud features are turned off.',
      'Sorting 6 made-up emails:',
      '  ✓ “Staff PM role at Acme (remote)”: recruiter (92% sure, 1.3s)',
      '  ✓ “Director of Data Platform at Acme | Up to $180k + bonus”: recruiter (92% sure, 1.3s), pay up to 180000 USD per year',
      '  ✓ “Re: Director of Data Platform at Acme”: recruiter (92% sure, 1.3s), pay up to 180000 USD per year, remote true',
      '  ✓ “Engineering Manager, Payments (Denver)”: recruiter (92% sure, 1.3s), pay up to 230000 USD per year, remote false',
      '  ✓ “Field trip form due Friday”: needs_you (88% sure, 1.3s)',
      '  ✓ “Acme Weekly: 5 tips for winter”: newsletters (85% sure, 1.3s)',
      'Asking a made-up question about them, as Ask does:',
      expect.stringMatching(
        /^ {2}✓ “When is the field trip permission slip due\?”: “From your mail: .*by Friday, December 4\..*” \(1 search\(es\), 1 source\(s\), \d+\.\ds\)$/,
      ),
      'The local model is ready.',
    ]);
  });

  it('fails when the model can’t answer a made-up question for Ask', async () => {
    const fake = useFakeOllama();
    fake.askScript = [
      {
        toolCalls: [
          { name: 'answer', arguments: { answer: 'No idea.', found: false, sources: [] } },
        ],
      },
    ];
    const { lines, done } = run();
    await expect(done).rejects.toThrow(/couldn’t answer a made-up question/);
    expect(lines.at(-1)).toMatch(
      /^ {2}✗ “When is the field trip permission slip due\?”: “No idea\.”/,
    );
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
    await expect(done).rejects.toThrow(/got 5 of 6/);
    expect(lines).toContain(
      '  ✗ “Field trip form due Friday”: fyi (90% sure, 1.3s); expected needs_you',
    );
  });

  it('fails when the model misses the pay in a recruiter email’s subject', async () => {
    const fake = useFakeOllama();
    fake.answers.set('Up to $180k', { category: 'recruiter', confidence: 0.9 });
    fake.recruiterDetails.set('Up to $180k', { pay: null });
    const { lines, done } = run();
    await expect(done).rejects.toThrow(/got 5 of 6.*job details/);
    expect(lines).toContain(
      '  ✗ “Director of Data Platform at Acme | Up to $180k + bonus”: recruiter (90% sure, 1.3s), no pay; expected pay up to 180000 USD per year',
    );
  });

  it('stops at a missing model with the command to download it', async () => {
    useFakeOllama();
    await expect(run(undefined, 'qwen3:8b').done).rejects.toThrow(/ollama pull qwen3:8b/);
  });
});
