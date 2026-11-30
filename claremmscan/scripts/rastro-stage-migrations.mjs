import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { resolve, basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source=fileURLToPath(new URL('../supabase/',import.meta.url));
const manifest=JSON.parse(await readFile(join(source,'release-manifest.json'),'utf8'));
const [target, through]=process.argv.slice(2);
const names=new Set();
let previous='';
for (const [version,file] of manifest.migrations) {
  if (!/^\d{14}$/.test(version) || version<=previous || file!==basename(file) || !file.endsWith('.sql') || names.has(file)) {
    throw Error('El manifiesto contiene una versión o ruta inválida.');
  }
  previous=version;
  names.add(file);
  await readFile(join(source,file));
}
if (!manifest.migrations.some(([version])=>version===manifest.baseline)) throw Error('Baseline fuera del manifiesto.');
if (through && !manifest.migrations.some(([version])=>version===through)) throw Error('Versión fuera del manifiesto.');
if (target) {
  const folder=resolve(target,'supabase/migrations');
  const planned=new Map(manifest.migrations.filter(([version])=>!through || version<=through)
    .map(([version,file])=>[version+'_'+file,file]));
  await mkdir(folder,{recursive:true});
  for (const entry of await readdir(folder)) {
    if (!planned.has(entry)) throw Error('Directorio de migraciones ajeno al manifiesto.');
    const [candidate, canonical]=await Promise.all([readFile(join(folder,entry)),readFile(join(source,planned.get(entry)))]);
    if (!candidate.equals(canonical)) throw Error('La migración existente difiere del archivo canónico: '+entry);
  }
  for (const [name,file] of planned) await copyFile(join(source,file),join(folder,name));
}
console.log('Migraciones Rastro verificadas.');
