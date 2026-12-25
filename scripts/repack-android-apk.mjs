import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const BASE_APK = path.resolve('release', 'Viewer-Android.apk');
const KEYSTORE = path.resolve('release', 'viewer-release.keystore');
const keystorePass = process.env.VIEWER_KEYSTORE_PASS;
if (!keystorePass) { console.error('Missing VIEWER_KEYSTORE_PASS environment variable.'); process.exit(1); }
const ASSETS_PUBLIC = path.resolve('android', 'app', 'src', 'main', 'assets', 'public');
const ASSETS_CAP_CFG = path.resolve('android', 'app', 'src', 'main', 'assets', 'capacitor.config.json');
const BUILD_TOOLS = process.env['ANDROID_BUILD_TOOLS'] || '/tmp/android-tools/sdk/build-tools/35.0.0';

const WORK_DIR = '/tmp/apk-repack';
const UNPACK_DIR = path.join(WORK_DIR, 'unpacked');
const UNSIGNED_ZIP = path.join(WORK_DIR, 'unsigned.apk');
const ALIGNED_APK = path.join(WORK_DIR, 'aligned.apk');

function patchBinaryManifest(manifestPath, oldVersionCode, newVersionCode, oldVerName, newVerName) {
  const buf = Buffer.from(fs.readFileSync(manifestPath));
  let patchedCode = false;
  let patchedName = false;

  // 1. Parse ResourceMap chunk (type 0x0180) to locate string-pool index of android:versionCode (0x0101021b)
  let versionCodeNameIdx = -1;
  let offset = 8; // skip AXML header (type 0x0003, headerSize 8, fileSize)
  while (offset + 8 <= buf.length) {
    const chunkType = buf.readUInt16LE(offset);
    const headerSize = buf.readUInt16LE(offset + 2);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkSize < 8 || offset + chunkSize > buf.length) break;

    if (chunkType === 0x0180) {
      const count = (chunkSize - headerSize) / 4;
      for (let i = 0; i < count; i++) {
        if (buf.readUInt32LE(offset + headerSize + i * 4) === 0x0101021b) {
          versionCodeNameIdx = i;
          break;
        }
      }
    } else if (chunkType === 0x0102 && versionCodeNameIdx >= 0) {
      // XML_START_ELEMENT_TYPE: attrStart/attrSize/attrCount at offset+24..30
      const attrCount = buf.readUInt16LE(offset + 28);
      const attrsBase = offset + 36;
      for (let i = 0; i < attrCount; i++) {
        const aOff = attrsBase + i * 20;
        if (aOff + 20 > offset + chunkSize) break;
        const nameIdx = buf.readUInt32LE(aOff + 4);
        const valueType = buf.readUInt8(aOff + 15);
        const valueData = buf.readUInt32LE(aOff + 16);
        if (nameIdx === versionCodeNameIdx && valueType === 0x10 && valueData === oldVersionCode) {
          buf.writeUInt32LE(newVersionCode, aOff + 16);
          patchedCode = true;
        }
      }
    }
    offset += chunkSize;
  }

  // 2. Patch equal-length UTF-16LE versionName string ("1.1" -> "1.2") in StringPool
  if (oldVerName.length === newVerName.length) {
    const lenPrefix = Buffer.alloc(2);
    lenPrefix.writeUInt16LE(oldVerName.length, 0);
    const oldUtf16 = Buffer.concat([lenPrefix, Buffer.from(oldVerName, 'utf16le'), Buffer.from([0, 0])]);
    const newUtf16 = Buffer.concat([lenPrefix, Buffer.from(newVerName, 'utf16le'), Buffer.from([0, 0])]);
    const idx16 = buf.indexOf(oldUtf16);
    if (idx16 >= 0) {
      newUtf16.copy(buf, idx16);
      patchedName = true;
    } else {
      // UTF-8 string pool fallback
      const oldUtf8 = Buffer.concat([
        Buffer.from([oldVerName.length, oldVerName.length]),
        Buffer.from(oldVerName, 'utf8'),
        Buffer.from([0]),
      ]);
      const newUtf8 = Buffer.concat([
        Buffer.from([newVerName.length, newVerName.length]),
        Buffer.from(newVerName, 'utf8'),
        Buffer.from([0]),
      ]);
      const idx8 = buf.indexOf(oldUtf8);
      if (idx8 >= 0) {
        newUtf8.copy(buf, idx8);
        patchedName = true;
      }
    }
  }

  fs.writeFileSync(manifestPath, buf);
  console.log(`Manifest patch: versionCode=${patchedCode ? newVersionCode : 'unchanged'}, versionName=${patchedName ? newVerName : 'unchanged'}`);
}

fs.rmSync(WORK_DIR, { recursive: true, force: true });
fs.mkdirSync(UNPACK_DIR, { recursive: true });

// 1. Unpack base APK
execFileSync('unzip', ['-q', BASE_APK, '-d', UNPACK_DIR]);

// 2. Remove old signature files & old web bundle
const metaInf = path.join(UNPACK_DIR, 'META-INF');
if (fs.existsSync(metaInf)) {
  for (const name of fs.readdirSync(metaInf)) {
    if (/\.(SF|RSA|DSA|EC|MF)$/i.test(name)) {
      fs.rmSync(path.join(metaInf, name), { force: true });
    }
  }
}
fs.rmSync(path.join(UNPACK_DIR, 'assets', 'public'), { recursive: true, force: true });
fs.cpSync(ASSETS_PUBLIC, path.join(UNPACK_DIR, 'assets', 'public'), { recursive: true });
fs.copyFileSync(ASSETS_CAP_CFG, path.join(UNPACK_DIR, 'assets', 'capacitor.config.json'));

// 3. Patch AndroidManifest.xml versionCode 3 -> 4 & versionName 1.2 -> 1.3
patchBinaryManifest(path.join(UNPACK_DIR, 'AndroidManifest.xml'), 3, 4, '1.2', '1.3');

// 4. Repackage ZIP with resources.arsc stored uncompressed (required by Android 11+ / API 30+)
const pyZip = `
import os, sys, zipfile
root, out_zip = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out_zip, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames.sort()
        filenames.sort()
        for fn in filenames:
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, root).replace(os.sep, '/')
            comp = zipfile.ZIP_STORED if rel == 'resources.arsc' or rel.endswith('.so') else zipfile.ZIP_DEFLATED
            zf.write(full, rel, compress_type=comp)
`;
execFileSync('python3', ['-c', pyZip, UNPACK_DIR, UNSIGNED_ZIP], { stdio: 'inherit' });

function findTool(name) {
  const fromSdk = path.join(BUILD_TOOLS, name);
  if (fs.existsSync(fromSdk)) return fromSdk;
  return name;
}

// 5. Zipalign (4-byte alignment for resources.arsc & native libs)
execFileSync(findTool('zipalign'), ['-f', '-p', '4', UNSIGNED_ZIP, ALIGNED_APK], {
  stdio: 'inherit',
});

// 6. Sign with existing release keystore so Android upgrades cleanly in-place
execFileSync(
  findTool('apksigner'),
  [
    'sign',
    '--ks',
    KEYSTORE,
    '--ks-key-alias',
    'viewer',
    '--ks-pass', `pass:${keystorePass}`,
    '--key-pass', `pass:${keystorePass}`,
    '--out',
    BASE_APK,
    ALIGNED_APK,
  ],
  { stdio: 'inherit' },
);

// 7. Verify signature & manifest metadata
const verifyOut = execFileSync(
  findTool('apksigner'),
  ['verify', '--print-certs', BASE_APK],
  { encoding: 'utf8' },
);
console.log(verifyOut.split('\n').slice(0, 4).join('\n'));

const aaptBin = fs.existsSync(path.join(BUILD_TOOLS, 'aapt2')) ? path.join(BUILD_TOOLS, 'aapt2') : 'aapt';
const badging = execFileSync(aaptBin, ['dump', 'badging', BASE_APK], { encoding: 'utf8' });
console.log(badging.split('\n').slice(0, 2).join('\n'));

fs.rmSync(WORK_DIR, { recursive: true, force: true });
console.log(`Successfully repackaged & signed ${BASE_APK} (${(fs.statSync(BASE_APK).size / (1024 * 1024)).toFixed(2)} MB)`);
