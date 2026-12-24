jest.mock('../src/call_primus_zk', () => ({
  init: jest.fn(async () => true),
  getAttestation: jest.fn(async () => ({ retcode: '0' })),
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
import { eventReport } from '../src/utils/eventReport';

const params = JSON.stringify({
  appSignature: '0xsig',
  attRequest: {
    appId: 'app',
    userAddress: '0x0000000000000000000000000000000000000001',
    timestamp: Date.now(),
  },
});

const successContent = {
  balanceGreaterThanBaseValue: 'true',
  signature: '0xsig',
  encodedData: JSON.stringify({ ok: true }),
  extraData: '',
};

async function runWithResult(result: any) {
  (getAttestationResult as jest.Mock).mockResolvedValue(result);
  const sdk = new PrimusExtCoreTLS();
  return sdk.startAttestation(params);
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('startAttestation result handling', () => {
  it('resolves the parsed attestation on retcode 0 / true / signature', async () => {
    await expect(
      runWithResult({ retcode: '0', content: successContent, details: {} })
    ).resolves.toEqual({ ok: true });
  });

  it('rejects 00104 on balanceGreaterThanBaseValue false', async () => {
    await expect(
      runWithResult({
        retcode: '0',
        content: { ...successContent, balanceGreaterThanBaseValue: 'false' },
        details: {},
      })
    ).rejects.toMatchObject({ code: '00104' });
  });

  it('uses a known extraData errorCode on the false path', async () => {
    await expect(
      runWithResult({
        retcode: '0',
        content: {
          ...successContent,
          balanceGreaterThanBaseValue: 'false',
          extraData: JSON.stringify({ errorCode: -1002003 }),
        },
        details: {},
      })
    ).rejects.toMatchObject({ code: '-1002003' });
  });

  it('malformed extraData must not mask the 00104 rejection', async () => {
    await expect(
      runWithResult({
        retcode: '0',
        content: {
          ...successContent,
          balanceGreaterThanBaseValue: 'false',
          extraData: 'not json',
        },
        details: {},
      })
    ).rejects.toMatchObject({ code: '00104' });
  });

  it.each([
    ['boolean true instead of string', { ...successContent, balanceGreaterThanBaseValue: true }],
    ['uppercase TRUE', { ...successContent, balanceGreaterThanBaseValue: 'TRUE' }],
    ['missing balanceGreaterThanBaseValue', { signature: '0xsig', encodedData: '{}' }],
    ['empty balanceGreaterThanBaseValue', { ...successContent, balanceGreaterThanBaseValue: '' }],
    ['null balanceGreaterThanBaseValue', { ...successContent, balanceGreaterThanBaseValue: null }],
  ])('rejects 99999 on unexpected content shape: %s', async (_name, content) => {
    await expect(
      runWithResult({ retcode: '0', content, details: {} })
    ).rejects.toMatchObject({ code: '99999' });
  });

  it.each([
    ['malformed encodedData', { ...successContent, encodedData: 'not json' }],
    ['missing encodedData', { balanceGreaterThanBaseValue: 'true', signature: '0xsig' }],
    ['non-string encodedData', { ...successContent, encodedData: { ok: true } }],
    ['empty encodedData', { ...successContent, encodedData: '' }],
  ])('rejects 99999 (and does not report SUCCESS) on %s', async (_name, content) => {
    await expect(
      runWithResult({ retcode: '0', content, details: {} })
    ).rejects.toMatchObject({ code: '99999' });
    expect(eventReport).not.toHaveBeenCalledWith(
      expect.objectContaining({ status: 'SUCCESS' })
    );
  });

  it.each([
    ['numeric retcode 0', { retcode: 0, content: successContent, details: {} }],
    ['numeric retcode 2', { retcode: 2, content: {}, details: { errlog: { code: '50003' } } }],
    ['unexpected retcode 3', { retcode: '3', content: {}, details: {} }],
    ['missing retcode', { content: successContent, details: {} }],
    ['null result', null],
    ['undefined result', undefined],
    ['missing content on retcode 0', { retcode: '0', details: {} }],
    ['null content on retcode 0', { retcode: '0', content: null, details: {} }],
  ])('rejects 99999 on unexpected result shape: %s', async (_name, result) => {
    await expect(runWithResult(result)).rejects.toMatchObject({ code: '99999' });
  });

  it('passes through the algorithm error code on retcode 2', async () => {
    await expect(
      runWithResult({ retcode: '2', content: {}, details: { errlog: { code: '50003' } } })
    ).rejects.toMatchObject({ code: '50003' });
  });

  it.each([
    ['missing details', { retcode: '2', content: {} }],
    ['null details', { retcode: '2', content: {}, details: null }],
    ['missing errlog', { retcode: '2', content: {}, details: {} }],
    ['empty errlog', { retcode: '2', content: {}, details: { errlog: {} } }],
    ['empty code', { retcode: '2', content: {}, details: { errlog: { code: '' } } }],
  ])('rejects 99999 on retcode 2 with %s', async (_name, result) => {
    await expect(runWithResult(result)).rejects.toMatchObject({ code: '99999' });
  });

  it('normalizes a numeric algorithm error code to a string', async () => {
    await expect(
      runWithResult({ retcode: '2', content: {}, details: { errlog: { code: 50003 } } })
    ).rejects.toMatchObject({ code: '50003' });
  });

  it('accepts an already-parsed extraData object on the false path', async () => {
    await expect(
      runWithResult({
        retcode: '0',
        content: {
          ...successContent,
          balanceGreaterThanBaseValue: 'false',
          extraData: { errorCode: '-1002004' },
        },
        details: {},
      })
    ).rejects.toMatchObject({ code: '-1002004' });
  });

  it('rejects 00001 instead of throwing TypeError when getAttestation resolves null', async () => {
    (getAttestation as jest.Mock).mockResolvedValueOnce(null);
    const sdk = new PrimusExtCoreTLS();
    await expect(sdk.startAttestation(params)).rejects.toMatchObject({ code: '00001' });
  });

  it('a 99999 rejection does not wedge the next attestation', async () => {
    const sdk = new PrimusExtCoreTLS();
    (getAttestationResult as jest.Mock).mockResolvedValueOnce({
      retcode: '3',
      content: {},
      details: {},
    });
    await expect(sdk.startAttestation(params)).rejects.toMatchObject({ code: '99999' });
    (getAttestationResult as jest.Mock).mockResolvedValueOnce({
      retcode: '0',
      content: successContent,
      details: {},
    });
    await expect(sdk.startAttestation(params)).resolves.toEqual({ ok: true });
  });
});
