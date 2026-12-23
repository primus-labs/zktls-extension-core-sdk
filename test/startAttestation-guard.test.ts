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

const params = JSON.stringify({
  appSignature: '0xsig',
  attRequest: {
    appId: 'app',
    userAddress: '0x0000000000000000000000000000000000000001',
    timestamp: Date.now(),
  },
});

describe('startAttestation concurrency guard', () => {
  it('a rejected concurrent call must not disarm the guard of the in-flight call', async () => {
    let release!: () => void;
    (getAttestation as jest.Mock).mockImplementation(
      () => new Promise((resolve) => { release = () => resolve({ retcode: '0' }); })
    );
    (getAttestationResult as jest.Mock).mockResolvedValue({
      retcode: '0',
      content: {
        balanceGreaterThanBaseValue: 'true',
        signature: '0xsig',
        encodedData: JSON.stringify({ ok: true }),
        extraData: '',
      },
      details: {},
    });

    const sdk = new PrimusExtCoreTLS();
    const a = sdk.startAttestation(params); // in-flight, holds the guard
    await new Promise((r) => setTimeout(r, 10));

    // B is correctly rejected with 00003...
    await expect(sdk.startAttestation(params)).rejects.toMatchObject({ code: '00003' });
    // ...but must not clear A's flag: C must also be rejected, not admitted.
    await expect(sdk.startAttestation(params)).rejects.toMatchObject({ code: '00003' });

    release();
    await expect(a).resolves.toEqual({ ok: true });

    // After A finishes, the guard is free again.
    (getAttestation as jest.Mock).mockResolvedValue({ retcode: '0' });
    await expect(sdk.startAttestation(params)).resolves.toEqual({ ok: true });
  });
});
