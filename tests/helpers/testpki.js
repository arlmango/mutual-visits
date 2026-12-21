// Тестовая PKI на OpenSSL: УЦ, сертификаты с ИИН в SERIALNUMBER (как у НУЦ РК)
// и detached CMS над PDF — то же, что возвращает NCALayer (без ГОСТ и без TSP).
// Ключи создаются во временной папке на каждый прогон; ничего не хранится в проекте.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function opensslAvailable() {
  try {
    const v = execFileSync('openssl', ['version'], { encoding: 'utf8' });
    const m = /OpenSSL (\d+)\.(\d+)/.exec(v);
    return !!m && (Number(m[1]) > 3 || (Number(m[1]) === 3 && Number(m[2]) >= 4)); // нужны -not_before/-not_after
  } catch {
    return false;
  }
}

export function createPki() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-pki-'));
  const run = (args) => execFileSync('openssl', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  let n = 0;

  function ca(cn) {
    const id = `ca${n += 1}`;
    run(['req', '-utf8', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${id}.key`, '-out', `${id}.pem`, '-days', '30', '-subj', `/CN=${cn}/C=KZ`]);
    return { key: path.join(dir, `${id}.key`), cert: path.join(dir, `${id}.pem`) };
  }

  /** Сертификат подписанта, выданный УЦ: ИИН, CN, назначение и срок. */
  function cert({ issuer, iin, cn, auth = false, notBefore, notAfter }) {
    const id = `u${n += 1}`;
    run(['req', '-utf8', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${id}.key`, '-out', `${id}.csr`, '-subj', `/CN=${cn}/serialNumber=IIN${iin}/C=KZ`]);
    fs.writeFileSync(path.join(dir, `${id}.ext`), `extendedKeyUsage=${auth ? 'clientAuth' : 'emailProtection'}\nkeyUsage=critical,${auth ? 'digitalSignature,keyEncipherment' : 'nonRepudiation'}\n`);
    const validity = notBefore ? ['-not_before', notBefore, '-not_after', notAfter] : ['-days', '30'];
    run(['x509', '-req', '-in', `${id}.csr`, '-CA', issuer.cert, '-CAkey', issuer.key, '-CAcreateserial', '-out', `${id}.pem`, '-extfile', `${id}.ext`, ...validity]);
    const serial = execFileSync('openssl', ['x509', '-in', path.join(dir, `${id}.pem`), '-noout', '-serial'], { encoding: 'utf8' }).trim().split('=')[1].toLowerCase();
    return { key: path.join(dir, `${id}.key`), cert: path.join(dir, `${id}.pem`), chain: issuer.cert, serial };
  }

  /** Detached CMS (DER, base64) над данными, как basics.sign с encapsulate:false. */
  function sign(data, signer) {
    const input = path.join(dir, `doc${n += 1}.bin`);
    fs.writeFileSync(input, data);
    const der = execFileSync('openssl', ['cms', '-sign', '-binary', '-md', 'sha256', '-outform', 'DER', '-nosmimecap',
      '-in', input, '-signer', signer.cert, '-inkey', signer.key, '-certfile', signer.chain], { cwd: dir });
    return Buffer.from(der).toString('base64');
  }

  return { ca, cert, sign, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
