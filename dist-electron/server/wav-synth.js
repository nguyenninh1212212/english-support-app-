import fs from 'fs';
import path from 'path';
/**
 * Generates a real, compact, valid PCM WAV audio file containing a gentle,
 * melodic speech-rhythm phrase so seeded Listening textbook tracks work
 * immediately offline (play, seek, 0.5x-2x speed, A-B repeat) with zero external URLs.
 */
export function generateSampleWav(filePath, durationSeconds, seedFreq = 261.63) {
    const sampleRate = 16000;
    const numChannels = 1;
    const bitsPerSample = 16;
    const numSamples = Math.max(sampleRate * 2, Math.floor(sampleRate * durationSeconds));
    const dataSize = numSamples * numChannels * (bitsPerSample / 8);
    const buffer = Buffer.alloc(44 + dataSize);
    // RIFF header
    buffer.write('RIFF', 0);
    buffer.writeUInt32LE(36 + dataSize, 4);
    buffer.write('WAVE', 8);
    // fmt subchunk
    buffer.write('fmt ', 12);
    buffer.writeUInt32LE(16, 16);
    buffer.writeUInt16LE(1, 20); // PCM
    buffer.writeUInt16LE(numChannels, 22);
    buffer.writeUInt32LE(sampleRate, 24);
    buffer.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28);
    buffer.writeUInt16LE(numChannels * (bitsPerSample / 8), 32);
    buffer.writeUInt16LE(bitsPerSample, 34);
    // data subchunk
    buffer.write('data', 36);
    buffer.writeUInt32LE(dataSize, 40);
    // Gentle pentatonic study cadence so users clearly hear progress & speed changes
    const ratios = [1, 1.125, 1.25, 1.5, 1.667, 1.25, 1.125, 1];
    const noteLen = 0.85;
    for (let i = 0; i < numSamples; i++) {
        const t = i / sampleRate;
        const noteIndex = Math.floor(t / noteLen) % ratios.length;
        const localT = t % noteLen;
        const freq = seedFreq * ratios[noteIndex];
        // Soft envelope (attack + decay + gentle pause)
        let env = 0;
        if (localT < 0.04) {
            env = localT / 0.04;
        }
        else if (localT < 0.65) {
            env = Math.exp(-3.1 * (localT - 0.04));
        }
        else {
            env = 0;
        }
        // Subtle harmonic warmth
        const wave = Math.sin(2 * Math.PI * freq * t) * 0.72 +
            Math.sin(2 * Math.PI * freq * 2 * t) * 0.2 +
            Math.sin(2 * Math.PI * freq * 0.5 * t) * 0.08;
        const sample = Math.max(-1, Math.min(1, wave * env * 0.28));
        buffer.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, buffer);
    return buffer.length;
}
