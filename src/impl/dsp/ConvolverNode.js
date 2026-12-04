"use strict";

/**
 * Time-domain convolution kernel for one impulse-response channel.
 *
 * The coefficients are kept in Float64 so the multiply-accumulate stays close
 * to the mathematical convolution; the surrounding AudioBus is Float32 and
 * performs the final quantization.
 *
 * When normalization is requested the impulse response is scaled to unit
 * RMS: gain = sqrt(irLength / sum(coef^2)). The factor is derived from the
 * supplied impulse response itself, so swapping the room sample changes the
 * multiplier automatically.
 */
class ConvolverKernel {
  /**
   * @param {Float32Array|Float64Array} irChannelData
   * @param {boolean}                   normalize
   */
  constructor(irChannelData, normalize) {
    const length = irChannelData.length | 0;

    this.length = length;
    this.coeffs = new Float64Array(length);

    let energy = 0;

    for (let i = 0; i < length; i++) {
      const value = irChannelData[i] || 0;

      this.coeffs[i] = value;
      energy += value * value;
    }

    if (normalize && energy > 0) {
      const gain = Math.sqrt(length / energy);

      for (let i = 0; i < length; i++) {
        this.coeffs[i] *= gain;
      }
    }
  }

  /**
   * Render one block of convolution.
   *
   * At the start of a block `delay[r]` holds the input sample at global frame
   * `(blockStartFrame - 1 - r)`, i.e. `delay[0]` is the most recent past
   * sample. Samples of the current block are read directly from `input`.
   *
   * Writing the new delay line is done in place from high index to low index
   * so that the shift reads only still-unupdated old values.
   *
   * @param {Float32Array} input
   * @param {Float64Array} delay
   * @param {Float32Array} output
   * @param {number}       blockSize
   */
  processBlock(input, delay, output, blockSize) {
    const coeffs = this.coeffs;
    const irLength = this.length;

    for (let j = 0; j < blockSize; j++) {
      let sum = 0;

      // Taps whose input falls inside the current block:
      // y[blockStart + j] += h[t] * x[currentBlock[j - t]]
      const currentTapEnd = Math.min(irLength - 1, j);

      for (let t = 0; t <= currentTapEnd; t++) {
        sum += coeffs[t] * input[j - t];
      }

      // Taps whose input lies in an earlier block:
      // x[blockStart + j - t] === delay[t - j - 1]
      for (let t = j + 1; t < irLength; t++) {
        sum += coeffs[t] * delay[t - j - 1];
      }

      output[j] = sum;
    }

    // Shift the delay line forward by one block: the last `irLength` input
    // samples (current block first, then the previous delay line).
    for (let r = irLength - 1; r >= 0; r--) {
      if (r < blockSize) {
        delay[r] = input[blockSize - 1 - r];
      } else {
        delay[r] = delay[r - blockSize];
      }
    }
  }
}

const ConvolverNodeDSP = {
  /**
   * Per-node streaming state.
   *
   * `kernels`  - one ConvolverKernel per impulse-response channel
   * `delays`   - one input-history delay line per OUTPUT channel; every
   *              output is an independent convolution of its paired input
   *              channel with its mapped impulse-response channel
   * `buffer`   - the AudioBuffer the kernels were built from
   * `normalize`- the normalize flag the kernels were built with
   */
  dspInit() {
    this._convolver = {
      buffer: null,
      normalize: null,
      kernels: [],
      delays: []
    };
  },

  /**
   * (Re)build the convolution kernels from the current impulse response and
   * align the output bus channel count with the impulse-response channels.
   * Called from `ConvolverNode#setBuffer` and lazily from `dspProcess`.
   */
  dspUpdateBuffer() {
    if (!this._convolver) {
      this.dspInit();
    }

    const state = this._convolver;

    state.buffer = this._buffer;
    state.normalize = this._normalize;
    state.kernels = [];
    state.delays = [];

    if (this._audioData !== null) {
      const channelData = this._audioData.channelData;

      for (let ch = 0; ch < channelData.length; ch++) {
        state.kernels.push(new ConvolverKernel(channelData[ch], this._normalize));
      }

      // A stereo impulse response carries a distinct room for each output
      // channel (left wall / right wall); expose them on the output bus.
      this.outputs[0].setNumberOfChannels(channelData.length);
    }
  },

  /**
   * Rebuild only the coefficient scaling when the normalize switch flips;
   * the input delay lines (and therefore the ringing tail) are preserved.
   */
  dspUpdateNormalize() {
    if (!this._convolver) {
      this.dspInit();
    }

    const state = this._convolver;

    state.normalize = this._normalize;
    state.kernels = [];

    if (this._audioData !== null) {
      const channelData = this._audioData.channelData;

      for (let ch = 0; ch < channelData.length; ch++) {
        state.kernels.push(new ConvolverKernel(channelData[ch], this._normalize));
      }
    }
  },

  dspProcess() {
    const outputBus = this.outputs[0].bus;
    const inputBus = this.inputs[0].bus;

    // Without an impulse response the node stays a plain dry pass-through,
    // matching the behavior of a ConvolverNode that never received a buffer.
    if (this._buffer === null || this._audioData === null) {
      outputBus.zeros();
      outputBus.sumFrom(inputBus);
      return;
    }

    if (!this._convolver) {
      this.dspInit();
    }

    const state = this._convolver;

    if (state.buffer !== this._buffer) {
      this.dspUpdateBuffer();
    } else if (state.normalize !== this._normalize) {
      this.dspUpdateNormalize();
    }

    const blockSize = this.blockSize;
    const input = inputBus.getChannelData();
    const output = outputBus.getMutableData();
    const irLength = state.kernels[0].length;

    // Each output channel keeps its own copy of the input history so that
    // several impulse-response channels can be convolved independently from
    // the same (possibly mono) input.
    while (state.delays.length < output.length) {
      state.delays.push(new Float64Array(irLength));
    }

    for (let outCh = 0; outCh < output.length; outCh++) {
      const kernelIndex = state.kernels.length === 1
        ? 0
        : Math.min(outCh, state.kernels.length - 1);
      const kernel = state.kernels[kernelIndex];
      const inCh = Math.min(outCh, input.length - 1);
      const delay = state.delays[outCh];

      kernel.processBlock(input[inCh], delay, output[outCh], blockSize);
    }
  }
};

module.exports = ConvolverNodeDSP;
