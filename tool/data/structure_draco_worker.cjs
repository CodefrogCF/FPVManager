'use strict';
// Node-only adapter to the exact bundled Cesium browser worker. The shim is
// isolated in a worker thread: never change globals in the CLI/test process.
const { parentPort } = require('node:worker_threads');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const cesium = path.resolve(__dirname, '../../web/cesium');
global.self = global;
global.require = require;
global.__dirname = path.join(cesium, 'Workers');
global.postMessage = (data, transfers) => parentPort.postMessage(data, transfers);
(async () => {
    await import(pathToFileURL(path.join(cesium, 'Workers/decodeDraco.js')).href);
    const binary = readFileSync(path.join(cesium, 'ThirdParty/draco_decoder.wasm'));
    await self.onmessage({data: {id: 0, parameters: {webAssemblyConfig: {
        wasmBinaryFile: 'draco_decoder.wasm',
        wasmBinary: binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength)
    }}, canTransferArrayBuffer: false}});
    parentPort.on('message', data => self.onmessage({data}));
})().catch(error => { throw error; });
