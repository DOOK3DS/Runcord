/*
 * Runcord, a Discord client mod
 * Copyright (c) 2026 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Measures the real APNG -> GIF pipeline cost (gifenc + CRC32), as used by fakeNitro.
const { applyPalette, GIFEncoder, quantize } = require("gifenc");

const FRAMES = 30;
const SIZES = [160, 320];

function makeFrame(size, seed) {
    const data = new Uint8ClampedArray(size * size * 4);
    let s = (seed * 2654435761) >>> 0;
    for (let i = 0; i < data.length; i += 4) {
        s = (s * 1664525 + 1013904223) >>> 0;
        data[i] = ((i / 4) % size) * 255 / size | 0;
        data[i + 1] = (((i / 4 / size) | 0) * 255 / size) | 0;
        data[i + 2] = s & 0xff;
        data[i + 3] = 255;
    }
    return data;
}

const now = () => process.hrtime.bigint();
const elapsed = t => Number(process.hrtime.bigint() - t) / 1e6;

for (const size of SIZES) {
    const frames = Array.from({ length: FRAMES }, (_, i) => makeFrame(size, i + 1));
    quantize(frames[0], 256); // warmup

    let tq = 0, ta = 0, tw = 0;
    const encoder = GIFEncoder();
    for (const data of frames) {
        let t = now();
        const palette = quantize(data, 256);
        tq += elapsed(t);

        t = now();
        const index = applyPalette(data, palette);
        ta += elapsed(t);

        t = now();
        encoder.writeFrame(index, size, size, { transparent: true, palette, delay: 100 });
        tw += elapsed(t);
    }

    const t = now();
    encoder.finish();
    const tf = elapsed(t);

    const per = v => (v / FRAMES).toFixed(2);
    console.log(`\n${size}x${size} x ${FRAMES} frames (${(size * size * 4 / 1024).toFixed(0)} KB RGBA/frame)`);
    console.log(`  quantize      ${tq.toFixed(0)} ms total, ${per(tq)} ms/frame`);
    console.log(`  applyPalette  ${ta.toFixed(0)} ms total, ${per(ta)} ms/frame`);
    console.log(`  writeFrame    ${tw.toFixed(0)} ms total, ${per(tw)} ms/frame`);
    console.log(`  finish        ${tf.toFixed(0)} ms`);
    console.log(`  TOTAL         ${(tq + ta + tw + tf).toFixed(0)} ms`);
}

/* -------- CRC32 (same table/loop as src/utils/apng.ts) -------- */
const table = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
}
function crc32(bytes, start = 0, length = bytes.length - start) {
    let crc = -1;
    for (let i = start, l = start + length; i < l; i++) crc = (crc >>> 8) ^ table[(crc ^ bytes[i]) & 0xFF];
    return crc ^ (-1);
}

for (const mb of [1, 3, 6]) {
    const buf = new Uint8Array(mb * 1024 * 1024);
    for (let i = 0; i < buf.length; i++) buf[i] = (i * 31) & 0xff;
    const t = now();
    crc32(buf);
    console.log(`\nCRC32 ${mb} MB: ${elapsed(t).toFixed(2)} ms`);
}
