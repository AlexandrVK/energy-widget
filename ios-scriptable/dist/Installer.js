// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: blue; icon-glyph: cloud-download-alt;

// Установщик «Энергия (Николаев)» для Scriptable
// Запустите один раз — скрипт скачает EnergyWidget.js с GitHub в папку Scriptable.

const URL = 'https://raw.githubusercontent.com/AlexandrVK/energy-widget/main/ios-scriptable/dist/EnergyWidget.js';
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
