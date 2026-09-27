const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
for (const [file, before, after] of [
  ['@nozbe/simdjson/simdjson.podspec', ':ios => "11.0", :tvos => "11.0"', ':ios => "11.0", :tvos => "11.0", :osx => "14.0"'],
  ['llama.rn/llama-rn.podspec', ':ios => "13.0", :tvos => "13.0"', ':ios => "13.0", :tvos => "13.0", :osx => "14.0"'],
  ['@nozbe/watermelondb/WatermelonDB.podspec', ':ios => "12.0", :tvos => "12.0"', ':ios => "12.0", :tvos => "12.0", :osx => "14.0"'],
]) {
  const target = path.join(root, 'node_modules', file);
  const source = fs.readFileSync(target, 'utf8');
  if (!source.includes(after) && !source.includes(before)) throw new Error(`Patch no longer applies: ${file}`);
  fs.writeFileSync(target, source.replace(before, after));
}
