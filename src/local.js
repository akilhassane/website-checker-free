// Runs the tool on your own computer: reads an input file, writes results to the output folder.
import fs from 'node:fs';
import path from 'node:path';

const inputFile = process.argv[2] || 'input.json';
const outDir = process.argv[3] || 'output';
const rows = [];
const file = (...p) => path.join(...p);
const json = (p, fallback) => { try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; } };
const put = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
const cell = (v) => {
    let s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (/^[=+\-@\t\r]/.test(s) && typeof v === 'string') s = "'" + s; // stops spreadsheet formulas coming from web pages
    return '"' + s.replace(/"/g, '""') + '"';
};
function save() {
    put(file(outDir, 'results.json'), rows);
    const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    put(file(outDir, 'results.csv'), '\uFEFF' + [cols.map(cell).join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n'));
}
export const log = { info: (m) => console.log(m), warning: (m) => console.warn('Warning: ' + m) };
export const Actor = {
    init: async () => {},
    getInput: async () => {
        const v = json(inputFile, null);
        if (!v) throw new Error('Input file not found: ' + inputFile);
        return v;
    },
    useState: async (_name, initial) => initial,
    pushData: async (data) => { rows.push(...[data].flat()); },
    setValue: async (name, value) => put(file(outDir, name.toLowerCase() + '.json'), value),
    openKeyValueStore: async (name) => ({
        getValue: async (k) => json(file('state', name, k + '.json'), null),
        setValue: async (k, v) => put(file('state', name, k + '.json'), v),
    }),
    setStatusMessage: async (m) => console.log(m),
    exit: async (m) => { save(); if (m) console.log(m); console.log('Saved to ' + path.resolve(outDir)); },
    fail: async (m) => { save(); console.error('Failed: ' + m); process.exitCode = 1; },
};
