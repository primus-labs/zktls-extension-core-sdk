jest.mock('../src/call_primus_zk', () => ({
  init: jest.fn(async () => true),
  getAttestation: jest.fn(),
  getAttestationResult: jest.fn(),
}));
jest.mock('../src/api', () => ({
  getAppQuote: jest.fn(async () => ({ rc: 0, result: { remainingQuota: 10 } })),
}));
jest.mock('../src/utils/eventReport', () => ({
  eventReport: jest.fn(async () => undefined),
}));
jest.mock('../src/assembly_params', () => ({
  assemblyParams: jest.fn(() => ({})),
}));

import { PrimusExtCoreTLS } from '../src/index';
import { getAttestation, getAttestationResult } from '../src/call_primus_zk';
import { getAppQuote } from '../src/api';
import { assemblyParams } from '../src/assembly_params';

const params = JSON.stringify({
  appSignature: '0xsig',
  attRequest: {
    appId: 'app',
    userAddress: '0x0000000000000000000000000000000000000001',
    timestamp: Date.now(),
  },
});

const successResult = {
  retcode: '0',
  content: {
    balanceGreaterThanBaseValue: 'true',
    signature: '0xsig',
    encodedData: JSON.stringify({ ok: true }),
    extraData: '',
  },
  details: {},
};

function mockSuccess() {
  (getAttestation as jest.Mock).mockResolvedValue({ retcode: '0' });
  (getAttestationResult as jest.Mock).mockResolvedValue(successResult);
}

/** Start an attestation that stays in flight until release() is called. */
function startInFlight(sdk: PrimusExtCoreTLS) {
  let release!: () => void;
  let entered!: () => void;
  const enteredPromise = new Promise<void>((resolve) => { entered = resolve; });
  (getAttestation as jest.Mock).mockImplementationOnce(
    () => new Promise((resolve) => {
      entered();
      release = () => resolve({ retcode: '0' });
    })
  );
  (getAttestationResult as jest.Mock).mockResolvedValue(successResult);
  const promise = sdk.startAttestation(params);
  return { promise, entered: enteredPromise, release: () => release() };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSuccess();
});

describe('startAttestation concurrency guard', () => {
  it('a rejected concurrent call must not disarm the guard of the in-flight call', async () => {
    const sdk = new PrimusExtCoreTLS();
    const a = startInFlight(sdk);
    await a.entered;

    // B is correctly rejected with 00003...
    await expect(sdk.startAttestation(params)).rejects.toMatchObject({ code: '00003' });
    // ...but must not clear A's flag: C must also be rejected, not admitted.
    await expect(sdk.startAttestation(params)).rejects.toMatchObject({ code: '00003' });

    a.release();
    await expect(a.promise).resolves.toEqual({ ok: true });

    // After A finishes, the guard is free again.
    mockSuccess();
    await expect(sdk.startAttestation(params)).resolves.toEqual({ ok: true });
  });

  it('malformed / invalid concurrent calls must not disarm the guard', async () => {
    const sdk = new PrimusExtCoreTLS();
    const a = startInFlight(sdk);
    await a.entered;

    // Fails JSON parsing before ever reaching the guard check.
    await expect(sdk.startAttestation('not json')).rejects.toBeInstanceOf(SyntaxError);
    // Fails parameter validation before the guard check.
    await expect(sdk.startAttestation('{}')).rejects.toMatchObject({ code: '00005' });
    await expect(sdk.startAttestation(params, -1)).rejects.toMatchObject({ code: '00005' });
    await expect(sdk.startAttestation(undefined as any)).rejects.toBeInstanceOf(SyntaxError);
    await expect(sdk.startAttestation(null as any)).rejects.toMatchObject({ code: '00005' });
    await expect(sdk.startAttestation('null')).rejects.toMatchObject({ code: '00005' });

    // None of those may have cleared A's flag.
    await expect(sdk.startAttestation(params)).rejects.toMatchObject({ code: '00003' });

    a.release();
    await expect(a.promise).resolves.toEqual({ ok: true });
  });

  it('many concurrent calls are all rejected and only one attestation runs', async () => {
    const sdk = new PrimusExtCoreTLS();
    const a = startInFlight(sdk);
    await a.entered;

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => sdk.startAttestation(params))
    );
    for (const result of results) {
      expect(result.status).toBe('rejected');
      expect((result as PromiseRejectedResult).reason).toMatchObject({ code: '00003' });
    }
    expect(getAttestation).toHaveBeenCalledTimes(1);

    a.release();
    await expect(a.promise).resolves.toEqual({ ok: true });
  });

  it('the guard is shared across instances (single algorithm channel)', async () => {
    const sdk1 = new PrimusExtCoreTLS();
    const sdk2 = new PrimusExtCoreTLS();
    const a = startInFlight(sdk1);
    await a.entered;

    await expect(sdk2.startAttestation(params)).rejects.toMatchObject({ code: '00003' });
    await expect(sdk2.startAttestation('not json')).rejects.toBeInstanceOf(SyntaxError);
    await expect(sdk2.startAttestation(params)).rejects.toMatchObject({ code: '00003' });

    a.release();
    await expect(a.promise).resolves.toEqual({ ok: true });

    mockSuccess();
    await expect(sdk2.startAttestation(params)).resolves.toEqual({ ok: true });
  });

  it.each([
    ['getAttestation rejects', () => {
      (getAttestation as jest.Mock).mockRejectedValueOnce(new Error('channel closed'));
    }, /channel closed/],
    ['getAttestation returns a failure retcode', () => {
      (getAttestation as jest.Mock).mockResolvedValueOnce({ retcode: '2' });
    }, { code: '00001' }],
    ['getAttestationResult times out', () => {
      (getAttestationResult as jest.Mock).mockRejectedValueOnce({ code: 'timeout', data: null });
    }, { code: '00002' }],
    ['getAttestationResult rejects', () => {
      (getAttestationResult as jest.Mock).mockRejectedValueOnce(new Error('poll failed'));
    }, /poll failed/],
    ['app quote check fails', () => {
      (getAppQuote as jest.Mock).mockResolvedValueOnce({ rc: 0, result: { remainingQuota: 0 } });
    }, { code: '-1002003' }],
    ['assemblyParams throws', () => {
      (assemblyParams as jest.Mock).mockImplementationOnce(() => { throw new Error('bad params'); });
    }, /bad params/],
  ])('the guard is released after failure: %s', async (_name, arrange, expected) => {
    const sdk = new PrimusExtCoreTLS();
    arrange();
    await expect(sdk.startAttestation(params)).rejects.toMatchObject(
      expected instanceof RegExp ? { message: expect.stringMatching(expected) } : expected
    );

    mockSuccess();
    await expect(sdk.startAttestation(params)).resolves.toEqual({ ok: true });
  });

  it('the guard is released after a validation failure while idle', async () => {
    const sdk = new PrimusExtCoreTLS();
    await expect(sdk.startAttestation('{}')).rejects.toMatchObject({ code: '00005' });
    await expect(sdk.startAttestation(params)).resolves.toEqual({ ok: true });
  });
});
