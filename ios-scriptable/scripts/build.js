'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const DIST_DIR = path.join(ROOT, 'dist');
const OUT_FILE = path.join(DIST_DIR, 'EnergyWidget.js');
const INSTALLER_FILE = path.join(DIST_DIR, 'Installer.js');

const MODULE_ORDER = [
  'constants',
  'logic',
  'storage',
  'api',
  'render',
  'notifications',
  'widget',
  'interactiveDial',
  'ui',
  'main',
];

const { SCRIPT_VERSION, SCRIPT_BUILD, UPDATE_RAW_URL } = require(path.join(SRC_DIR, 'constants.js'));

function buildBundle() {
  if (!fs.existsSync(DIST_DIR)) {
    fs.mkdirSync(DIST_DIR, { recursive: true });
  }

  const moduleBlocks = MODULE_ORDER.map((name) => {
    const filePath = path.join(SRC_DIR, `${name}.js`);
    const code = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
    return `  './${name}': function(require, module, exports) {\n${code}\n  }`;
  });

  const bundle = `// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-green; icon-glyph: bolt;

// Энергия — виджет графика отключений для Николаева (iOS / Scriptable)
// Версия ${SCRIPT_VERSION} (сборка ${SCRIPT_BUILD})
// Собрано автоматически из ios-scriptable/src/. Не редактируйте вручную, если используете сборку.

(function () {
  'use strict';

  const __modules = {
${moduleBlocks.join(',\n\n')}
  };

  const __cache = {};
  function __require(id) {
    const key = id.replace(/\\.js$/, '');
    if (__cache[key]) return __cache[key].exports;
    const factory = __modules[key];
    if (!factory) throw new Error('Module not found: ' + id);
    const mod = { exports: {} };
    __cache[key] = mod;
    factory(__require, mod, mod.exports);
    return mod.exports;
  }

  __require('./main');
})();
`;

  fs.writeFileSync(OUT_FILE, bundle, 'utf8');

  const installer = `// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: blue; icon-glyph: cloud-download-alt;

// Установщик «Энергия (Николаев)» для Scriptable
// Запустите один раз — скрипт скачает EnergyWidget.js с GitHub в папку Scriptable.

const URL = '${UPDATE_RAW_URL}';
const TARGET_NAME = 'EnergyWidget';

async function install() {
  const req = new Request(URL + '?t=' + Date.now());
  req.timeoutInterval = 15;
  const code = await req.loadString();
  if (!code || !code.includes('Variables used by Scriptable')) {
    throw new Error('Не удалось загрузить корректный файл скрипта');
  }
  let fm;
  try {
    fm = FileManager.iCloud();
  } catch (_) {
    fm = FileManager.local();
  }
  const dest = fm.joinPath(fm.documentsDirectory(), TARGET_NAME + '.js');
  fm.writeString(dest, code);

  const a = new Alert();
  a.title = 'Установлено';
  a.message = 'Скрипт «' + TARGET_NAME + '» сохранён в Scriptable. Откройте его для выбора адреса и добавьте виджет на экран «Домой».';
  a.addAction('OK');
  await a.presentAlert();
}

install()
  .catch(async (err) => {
    const a = new Alert();
    a.title = 'Ошибка установки';
    a.message = String(err && err.message ? err.message : err);
    a.addAction('OK');
    await a.presentAlert();
  })
  .finally(() => Script.complete());
`;

  fs.writeFileSync(INSTALLER_FILE, installer, 'utf8');

  console.log(
    `Built ${path.relative(ROOT, OUT_FILE)} (${(Buffer.byteLength(bundle, 'utf8') / 1024).toFixed(1)} KB, v${SCRIPT_VERSION} build ${SCRIPT_BUILD})`
  );
  console.log(`Built ${path.relative(ROOT, INSTALLER_FILE)}`);
}

buildBundle();
