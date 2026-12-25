import { assemblyParams } from '../src/assembly_params';

function subconditionsFor(op?: string, parseType = 'json') {
  const att: any = {
    attRequest: {
      appId: 'test-app',
      userAddress: '0x0000000000000000000000000000000000000000',
      timestamp: 0,
      request: { url: 'https://example.com/api', method: 'GET', header: {}, body: '' },
      responseResolves: [
        { keyName: 'name', parsePath: '$.name', parseType, op, value: 'alice' },
      ],
    },
    appSignature: '0x',
  };
  const algorithmUrls: any = {
    primusMpcUrl: 'wss://mpc.example.com/algorithm',
    primusProxyUrl: 'wss://proxy.example.com/algorithm',
    proxyUrl: 'wss://proxy.example.com/algoproxy',
  };
  const params = assemblyParams(att, algorithmUrls);
  return params.responses[0].conditions.subconditions[0];
}

describe('assemblyParams op mapping', () => {
  it.each(['>', '>=', '=', '!=', '<', '<=', 'STREQ', 'STRNEQ'])(
    'maps comparison op %s to FIELD_RANGE',
    (op) => {
      expect(subconditionsFor(op)).toMatchObject({ op, type: 'FIELD_RANGE' });
    }
  );

  it.each(['STRCASEEQ', 'STRCASENEQ'])(
    'maps case-insensitive op %s to FIELD_RANGE like zktls-core-sdk',
    (op) => {
      expect(subconditionsFor(op)).toMatchObject({
        field: '$.name',
        op,
        type: 'FIELD_RANGE',
        value: 'alice',
      });
    }
  );

  it('maps SHA256_WITH_SALT to a salted-hash reveal like zktls-core-sdk', () => {
    expect(subconditionsFor('SHA256_WITH_SALT')).toMatchObject({
      field: { type: 'FIELD_ARITHMETIC', op: 'SHA256_WITH_SALT', field: '$.name' },
      op: 'REVEAL_SALTTED_HASH',
      type: 'FIELD_REVEAL',
    });
  });

  it('keeps SHA256_EX mapping unchanged', () => {
    expect(subconditionsFor('SHA256_EX')).toMatchObject({
      field: { type: 'FIELD_ARITHMETIC', op: 'SHA256', field: '$.name' },
      op: 'REVEAL_HEX_STRING',
      type: 'FIELD_REVEAL',
    });
  });

  it('keeps SHA256 mapping unchanged', () => {
    expect(subconditionsFor('SHA256')).toMatchObject({
      field: '$.name',
      op: 'SHA256',
      type: 'FIELD_VALUE',
    });
  });

  it('keeps plain reveal unchanged when op is omitted', () => {
    expect(subconditionsFor(undefined)).toMatchObject({
      field: '$.name',
      op: 'REVEAL_STRING',
      type: 'FIELD_REVEAL',
    });
  });

  it('keeps html parsePath handling for case-insensitive ops', () => {
    expect(subconditionsFor('STRCASEEQ', 'html')).toMatchObject({
      field: '$.name?',
      op: 'STRCASEEQ',
      type: 'FIELD_RANGE',
    });
  });
});
