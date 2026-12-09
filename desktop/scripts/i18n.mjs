// Copies the web's dictionaries (frontend/src/shared/i18n) into i18n/*.json:
// the app uses the same keys and the same translations.
//   node scripts/i18n.mjs
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const web = join(root, '..', 'frontend', 'src', 'shared', 'i18n')
for (const lang of ['es', 'en']) {
  const dict = (await import(pathToFileURL(join(web, `${lang}.ts`)).href))[lang]
  writeFileSync(join(root, 'i18n', `${lang}.json`), JSON.stringify(dict, null, 1) + '\n')
  console.log(lang, Object.keys(dict).length)
}
