// Runs work in parallel and saves each result as soon as it is ready.
import { Actor, log } from './local.js';

export async function runAll({ keys, work, concurrency, unit, errorRow, freeRows = [] }) {
    const queue = [...keys];
    let ok = 0, bad = freeRows.length, count = 0;
    if (freeRows.length) await Actor.pushData(freeRows);
    const worker = async () => {
        while (queue.length) {
            const key = queue.shift();
            let result;
            try { result = await work(key); } catch (e) {
                log.warning(key + ': ' + e.message);
                result = { row: errorRow(key, e), paid: false };
            }
            await Actor.pushData(result.row);
            if (result.paid) ok += 1; else bad += 1;
            if (++count % 25 === 0) await Actor.setStatusMessage(count + ' of ' + keys.length + ' ' + unit + ' checked');
        }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
    return { checked: ok, notChecked: bad, message: ok + ' ' + unit + ' checked' + (bad ? ', ' + bad + ' invalid or failed' : '') + '.' };
}
