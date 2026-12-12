'use strict';
const { Worker } = require('node:worker_threads');
const path = require('node:path');
// One in-flight decode; callers serialize through the shared vertical kernel.
// A hung/corrupt worker is terminated and a later call may initialize anew.
function createDecoder() {
    const worker = new Worker(path.join(__dirname, 'structure_draco_worker.cjs'));
    let pending = null, dead = false, next = 0;
    function stop(error) {
        dead = true;
        if (pending) { const p = pending; pending = null; clearTimeout(p.timer); p.reject(error); }
        void worker.terminate();
    }
    function wait(id, parameters) {
        if (dead || pending) return Promise.reject(Error('Draco worker unavailable or busy'));
        worker.ref();
        return new Promise((resolve, reject) => {
            pending = {id, resolve, reject, timer: setTimeout(() => stop(Error('Draco worker timeout')), 30000)};
            if (parameters) worker.postMessage({id, parameters, canTransferArrayBuffer: false});
        });
    }
    worker.on('message', message => {
        if (!pending || message.id !== pending.id) return;
        const p = pending; pending = null; clearTimeout(p.timer); worker.unref();
        if (message.error) p.reject(Error(message.error.message ?? String(message.error)));
        else p.resolve(message.result);
    });
    worker.on('error', stop);
    worker.on('exit', code => { if (!dead) stop(Error('Draco worker exited: ' + code)); });
    return {ready: wait(0), decode: parameters => wait(++next, parameters), destroy: () => stop(Error('Draco worker closed'))};
}
module.exports = {createDecoder};
