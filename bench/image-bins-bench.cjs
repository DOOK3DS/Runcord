/*
 * Runcord, a Discord client mod
 * Copyright (c) 2026 RuncordDev and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Maps APNG -> GIF conversion cost against the number of distinct rgb565 bins,
// which is what actually drives gifenc's O(bins^2) median-cut.
const { applyPalette, GIFEncoder, quantize } = require("gifenc");

const SIZE = 160; // fakeNitro DEFAULT_STICKER_SIZE
const FRAMES = 30;
const now = () => process.hrtime.bigint();
const el = t => Number(process.hrtime.bigint() - t) / 1e6;

function paletteOf(n) {
    const p = [];
    let s = 12345;
    for (let i = 0; i < n; i++) {
        s = (s * 1664525 + 1013904223) >>> 0;
        p.push([(s >> 16) & 0xff, (s >> 8) & 0xff, s & 0xff, 255]);
    }
    return p;
}

function frameWithBins(n, shift) {
    const pal = paletteOf(n);
    const data = new Uint8ClampedArray(SIZE * SIZE * 4);
    let s = shift;
    for (let i = 0; i < SIZE * SIZE; i++) {
        s = (s * 1664525 + 1013904223) >>> 0;
        // mostly large flat regions, like sticker art: repeat runs of the same color
        const c = pal[((s >>> 8) % n + (i >> 6)) % n];
        data[i * 4] = c[0];
        data[i * 4 + 1] = c[1];
        data[i * 4 + 2] = c[2];
        data[i * 4 + 3] = 255;
    }
    return data;
}

console.log(`APNG->GIF core cost, ${SIZE}x${SIZE}, ${FRAMES} frames\n`);
console.log("bins     quantize/frame   applyPalette/frame   total 30 frames");
for (const n of [256, 512, 1024, 2048, 4096, 8192]) {
    const frame = frameWithBins(n, 1);
    // Count actual distinct rgb565 bins to label honestly
    const seen = new Set();
    for (let i = 0; i < frame.length; i += 4) {
        const r = frame[i], g = frame[i + 1], b = frame[i + 2];
        seen.add(((r << 8) & 0xf800) | ((g << 3) & 0x07e0) | (b >> 3));
    }
    quantize(frame, 256); // warmup

    let tq = 0, ta = 0;
    for (let f = 0; f < FRAMES; f++) {
        const data = f === 0 ? frame : frameWithBins(n, f + 7);
        let t = now();
        const palette = quantize(data, 256);
        tq += el(t);
        t = now();
        applyPalette(data, palette);
        ta += el(t);
    }
    const q = tq / FRAMES, a = ta / FRAMES;
    console.log(
        String(seen.size).padEnd(8),
        `${q.toFixed(2)} ms`.padStart(14),
        `${a.toFixed(2)} ms`.padStart(20),
        `${(tq + ta).toFixed(0)} ms`.padStart(17)
    );
}

/* Full pipeline at realistic bins, in the exact order fakeNitro runs it */
console.log("\nfull fakeNitro loop (quantize + applyPalette + writeFrame):");
const frame = frameWithBins(2048, 3);
quantize(frame, 256);
let total = 0;
const gif = GIFEncoder();
for (let f = 0; f < FRAMES; f++) {
    const data = frameWithBins(2048, f + 3);
    const t = now();
    const palette = quantize(data, 256);
    const index = applyPalette(data, palette);
    gif.writeFrame(index, SIZE, SIZE, { transparent: true, palette, delay: 100 });
    total += el(t);
}
gif.finish();
console.log(`  ${total.toFixed(0)} ms for ${FRAMES} frames (${(total / FRAMES).toFixed(1)} ms/frame)`);
