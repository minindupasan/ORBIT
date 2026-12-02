/*
 * Code Builder test: generate many option combinations and compile / run each.
 *   node test/codegen/run.ts [outDir] [--arduino]
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generate, type Templates } from '../../src/codegen/generate.ts';
import { DEFAULTS, type BuildOptions } from '../../src/codegen/options.ts';

const here = dirname(fileURLToPath(import.meta.url));
const studio = join(here, '..', '..');
const libDir = join(studio, 'src', 'codegen', 'lib');
const out = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : join(studio, '.codegen-test');
const arduino = process.argv.includes('--arduino');

function loadTemplates(): Templates {
  const t: Templates = {};
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) { if (n !== '__pycache__') walk(p); }
      else t[relative(libDir, p)] = readFileSync(p, 'utf8');
    }
  };
  walk(libDir);
  return t;
}

const T = loadTemplates();
const variants: [string, Partial<BuildOptions>][] = [
  ['default', {}],
  ['imu6dof', { mag: false, fusionUseMag: false }],
  ['imu-only-raw', { mag: false, baro: false, fusion: 'none', fusionUseMag: false, altitude: 'none', pdr: false }],
  ['mag-only', { imu: false, baro: false, fusion: 'none', altitude: 'none', pdr: false }],
  ['baro-only', { imu: false, mag: false, fusion: 'none', fusionUseMag: false, altitude: 'baro', pdr: false }],
  ['mahony-baro', { fusion: 'mahony', fusionGain: 1.0, fusionGainI: 0.02, altitude: 'baro', pdr: false }],
  ['complementary-nopdr', { fusion: 'complementary', fusionGain: 1.0, pdr: false }],
  ['pdr-no-baro', { baro: false, altitude: 'none' }],
  ['filters-on', { accelLpfHz: 20, gyroLpfHz: 40, magLpfHz: 5, magFieldUt: 48, hardIron: [1.5, -2, 3], softIron: [1.02, 0.98, 1], mmcMap: [-2, 1, 3] }],
];

let fails = 0;
const run = (cmd: string, cwd: string) => {
  try { execSync(cmd, { cwd, stdio: 'pipe' }); return true; }
  catch (e: any) { console.log(`    $ ${cmd}\n${String(e.stdout || '') + String(e.stderr || '')}`.slice(0, 3000)); return false; }
};
const write = (dir: string, files: { path: string; content: string }[]) => {
  rmSync(dir, { recursive: true, force: true });
  for (const f of files) { const p = join(dir, f.path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, f.content); }
};
const report = (name: string, ok: boolean) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) fails++; };

const micros = 'uint32_t micros(void) { static uint32_t t; return t += 100; }\n';

for (const [name, v] of variants) {
  console.log(`\n${name}`);
  for (const lang of ['c', 'cpp'] as const) {
    const o: BuildOptions = { ...DEFAULTS, ...v, language: lang, platform: 'custom' };
    const dir = join(out, `${name}-${lang}`);
    write(dir, generate(o, T));
    writeFileSync(join(dir, 'stub.c'), '#include <stdint.h>\n' + micros);
    const cc = `cc -std=c99 -pedantic -Wall -Wextra -Werror -O2 -Iorbit -c`;
    const objs = readdirSync(join(dir, 'orbit')).filter(n => n.endsWith('.c'));
    let ok = objs.every(n => run(`${cc} orbit/${n} -o orbit/${n.replace('.c', '.o')}`, dir));
    ok = ok && run(`cc -c stub.c -o stub.o`, dir);
    ok = ok && (lang === 'c'
      ? run(`cc -std=c99 -Wall -Wextra -Werror -Iorbit examples/main.c orbit/*.o stub.o -lm -o app`, dir)
      : run(`c++ -std=c++11 -Wall -Wextra -Werror -Iorbit examples/main.cpp orbit/*.o stub.o -lm -o app`, dir));
    report(`${lang} compiles (-Wall -Wextra -Werror -pedantic)`, ok);
  }
  {
    const o: BuildOptions = { ...DEFAULTS, ...v, language: 'python', imuRateHz: 100 };
    const dir = join(out, `${name}-py`);
    write(dir, generate(o, T));
    let ok = run(`python3 -m py_compile orbit/*.py example.py`, dir);
    if (ok && o.imu && o.mag && o.baro && o.fusion !== 'none' && o.pdr && o.altitude === 'kalman' && !o.magFieldUt)
      ok = run(`python3 ${join(studio, 'test', 'python', 'sim_test.py')} ${dir}`, dir);
    report('python compiles' + (o.fusion !== 'none' && o.mag && o.baro && o.pdr && !o.magFieldUt ? ' + passes hardware simulation' : ''), ok);
  }
  if (arduino) {
    const o: BuildOptions = { ...DEFAULTS, ...v, language: 'arduino' };
    const dir = join(out, `${name}-arduino`);
    write(dir, generate(o, T));
    for (const fqbn of ['STMicroelectronics:stm32:GenF4:pnum=BLACK_F407VE', 'esp32:esp32:esp32']) {
      const ok = run(`arduino-cli compile --fqbn ${fqbn} --library OrbitIMU OrbitIMU/examples/Basic`, dir)
        && (name !== 'default' || run(`arduino-cli compile --fqbn ${fqbn} --library OrbitIMU OrbitIMU/examples/StudioStream`, dir));
      report(`arduino ${fqbn.split(':')[1]}`, ok);
    }
  }
}

// the C hardware simulation against the generated default build
{
  const dir = join(out, 'default-c');
  const ok = run(`cc -std=c99 -O2 -Iorbit ${join(studio, 'test', 'c', 'sim_test.c')} orbit/orbit*.c -lm -o sim && ./sim`, dir);
  report('generated C default build passes hardware simulation', ok);
}

console.log(fails ? `\n${fails} FAILED` : '\nall variants passed');
process.exit(fails ? 1 : 0);
