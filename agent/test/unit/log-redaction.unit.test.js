// agent/test/unit/log-redaction.unit.test.js
// 日志脱敏单元测试：已知密钥格式 + 敏感键名赋值/参数 + 普通命令不误伤
// 运行：node --test agent/test/unit/log-redaction.unit.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { redactText, redactDetails, MASK } from '../../src/redact.js';

describe('redactText - 高置信度密钥格式', () => {
  test('常见平台令牌前缀', () => {
    const cases = [
      'sk-1234567890abcdefghijklmnop',
      'sk-ant-api03-abcdefghijklmnopqrstuvwxyz',
      'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      'github_pat_11ABCDEFG0123456789_abcdefghijklmnop',
      'AKIAIOSFODNN7EXAMPLE',
      'AIzaSyA1234567890abcdefghijklmnopqrstuv',
      'xoxb-1234567890-abcdefghij',
      'npm_abcdefghijklmnopqrstuvwxyz0123456789',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop',
    ];
    for (const secret of cases) {
      const out = redactText(`echo ${secret}`);
      assert.ok(out.includes(MASK), `应脱敏: ${secret} -> ${out}`);
      assert.ok(!out.includes(secret), `不得残留明文: ${secret} -> ${out}`);
    }
  });

  test('PEM 私钥块整体脱敏', () => {
    const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----';
    const out = redactText(`cat ${pem}`);
    assert.equal(out, `cat ${MASK}`);
  });

  test('URL 内嵌密码与 Authorization 头', () => {
    const urlOut = redactText('git clone https://user:my-secret-pass@github.com/org/repo.git');
    assert.ok(!urlOut.includes('my-secret-pass'));
    assert.ok(urlOut.includes(`user:${MASK}@`));

    const headerOut = redactText('curl -H "Authorization: Bearer abcdefghijklmnop" https://api.example.com');
    assert.ok(!headerOut.includes('abcdefghijklmnop'));
    assert.ok(headerOut.includes(MASK));
  });

  test('curl -u 用户密码', () => {
    const out = redactText('curl -u admin:s3cr3t https://example.com');
    assert.ok(!out.includes('s3cr3t'));
    assert.ok(out.includes(`admin:${MASK}`));
  });
});

describe('redactText - 上下文启发式', () => {
  test('环境变量/代码赋值', () => {
    const out = redactText('export OPENAI_API_KEY=sk-custom-value-123456 && npm run build');
    assert.ok(!out.includes('sk-custom-value-123456'));
    assert.ok(out.includes(`OPENAI_API_KEY=${MASK}`));
    assert.ok(out.includes('npm run build'));
  });

  test('JSON / YAML 形式的敏感键', () => {
    const jsonOut = redactText('{"apiKey": "custom-key-with spaces", "model": "gpt-4"}');
    assert.ok(!jsonOut.includes('custom-key-with spaces'));
    assert.ok(jsonOut.includes(`"apiKey": "${MASK}"`));
    assert.ok(jsonOut.includes('"model": "gpt-4"'));

    const yamlOut = redactText('password: my-pass-123\nhost: localhost');
    assert.ok(!yamlOut.includes('my-pass-123'));
    assert.ok(yamlOut.includes(`password: ${MASK}`));
    assert.ok(yamlOut.includes('host: localhost'));
  });

  test('敏感键值为嵌套对象或数组时整体脱敏且保持 JSON 结构', () => {
    const objOut = redactText('echo {"token": {"value": "leak-value"}, "model": "gpt-4"}');
    assert.ok(!objOut.includes('leak-value'));
    assert.ok(objOut.includes(`"token": "${MASK}"`));
    assert.ok(objOut.includes('"model": "gpt-4"'));

    const arrayOut = redactText('echo {"apiKey": ["leak-array-item"]}');
    assert.ok(!arrayOut.includes('leak-array-item'));
    assert.ok(arrayOut.includes(`"apiKey": "${MASK}"`));

    const nestedOut = redactText('curl -d \'{"credentials": {"token": {"nested": "deep-secret"}, "name": "a}b"}}\'');
    assert.ok(!nestedOut.includes('deep-secret'));
    assert.ok(nestedOut.includes(`"credentials": "${MASK}"`));
  });

  test('CLI 参数形式（= 与空格分隔，含带前缀的敏感参数名）', () => {
    const eqOut = redactText('mycli --api-key=abc123 --token=def456');
    assert.ok(!eqOut.includes('abc123'));
    assert.ok(!eqOut.includes('def456'));

    const spaceOut = redactText('mycli --password "my secret pass" --token xyz789');
    assert.ok(!spaceOut.includes('my secret pass'));
    assert.ok(!spaceOut.includes('xyz789'));

    const prefixedOut = redactText('mycli --access-token secret123 --auth-token auth456 --db-password db789');
    assert.ok(!prefixedOut.includes('secret123'));
    assert.ok(!prefixedOut.includes('auth456'));
    assert.ok(!prefixedOut.includes('db789'));
    assert.ok(prefixedOut.includes(`--access-token ${MASK}`));
    assert.ok(prefixedOut.includes(`--auth-token ${MASK}`));
    assert.ok(prefixedOut.includes(`--db-password ${MASK}`));
  });

  test('常见凭据缩写键名脱敏，且不误伤普通单词', () => {
    for (const [cmd, secret] of [
      ['DB_PASS=super-secret-value', 'super-secret-value'],
      ['export MYSQL_PWD=super-secret', 'super-secret'],
      ['export REDIS_AUTH=my-auth-token', 'my-auth-token'],
    ]) {
      const out = redactText(cmd);
      assert.ok(!out.includes(secret), `应脱敏: ${cmd} -> ${out}`);
      assert.ok(out.includes(MASK), `应替换为掩码: ${cmd} -> ${out}`);
    }

    for (const cmd of ['bypass_cache=1', 'compass: north', 'mycli --author John']) {
      assert.equal(redactText(cmd), cmd);
    }
  });

  test('普通命令不误伤', () => {
    const cmds = [
      'git status',
      'npm run build',
      'curl https://example.com/api/users',
      'ls -la /Users/me/project',
      'echo "hello world"',
    ];
    for (const cmd of cmds) {
      assert.equal(redactText(cmd), cmd);
    }
  });
});

describe('redactDetails - 日志详情字段', () => {
  test('敏感字段名整体替换，普通字段保留', () => {
    const input = {
      command: 'export API_TOKEN=raw-secret-123',
      token: 'raw-token',
      apiKey: 'raw-key',
      nested: { password: 'raw-password', host: 'localhost' },
      execId: 'exec_123',
      exitCode: 0,
    };
    const out = redactDetails(input);
    assert.equal(out.token, MASK);
    assert.equal(out.apiKey, MASK);
    assert.equal(out.nested.password, MASK);
    assert.equal(out.nested.host, 'localhost');
    assert.equal(out.execId, 'exec_123');
    assert.equal(out.exitCode, 0);
    assert.ok(!out.command.includes('raw-secret-123'));
    assert.ok(out.command.includes(`API_TOKEN=${MASK}`));
    // 不修改原对象
    assert.equal(input.token, 'raw-token');
  });

  test('常见凭据缩写字段名命中敏感键，普通字段不受影响', () => {
    const out = redactDetails({ DB_PASS: 'p', MYSQL_PWD: 'w', REDIS_AUTH: 'a', bypass: 'keep', author: 'keep' });
    assert.equal(out.DB_PASS, MASK);
    assert.equal(out.MYSQL_PWD, MASK);
    assert.equal(out.REDIS_AUTH, MASK);
    assert.equal(out.bypass, 'keep');
    assert.equal(out.author, 'keep');
  });
});
